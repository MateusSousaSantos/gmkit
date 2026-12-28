# Walls

Everything is top-down, so a wall is a shape on the ground plane: no wall faces, no y-sorting. There are two kinds, and both become the same thing: **blocking edges** that lighting, fog, and movement read.

| Kind | Example | Stored as |
|---|---|---|
| Thick wall | Cliff, rock mass, solid stone | A terrain with blocking flags, painted like any terrain |
| Edge wall | House walls, partitions, pillars | A wall on a grid edge or a single on a grid corner, drawn with autotiled sprites |

## Thick walls: blocking terrains

Unchanged: `Terrain.blocks_light` / `blocks_move`. The outline is the cell edges between a blocking and a non-blocking cell (`edges.rs`).

## Edge walls

A wall sits on the edge between two cells. Edges are axis-aligned and one tile long; there are no diagonals. A **single** is a wall piece alone on a corner (a pillar or post).

```
 vertex ●───edge───●        each vertex picks its sprite from the
        │          │        4 edges that touch it: N=1 E=2 S=4 W=8
       edge  cell edge
        │          │        a single on a vertex with no edges = mask 0
        ●───edge───●
```

### Model

```rust
type WallTypeId = u16;                                   // unique within its layer
enum Side        { Top, Left, Corner }                   // Corner = the cell's top-left vertex
struct EdgeCoord { cell: TileCoord, side: Side }
struct EdgeWall  { ty: WallTypeId, opening: Option<Opening> }   // openings.md
struct WallChunk([Option<EdgeWall>; 3 * 32 * 32])        // tops, then lefts, then corners
struct WallType  { id: WallTypeId, name, atlas: Option<LibraryId>, color: u32, tag }
struct Layer     { ..., walls: HashMap<ChunkCoord, WallChunk>, wall_types: Vec<WallType> }
```

| Decision | Why |
|---|---|
| Cell `(x,y)` owns its top edge, left edge and top-left corner | Every piece has exactly one owner and one chunk, the same rule `edges.rs` uses. Chunks stay 32×32. |
| Store pieces, derive vertex sprites at render time | Same as terrains: undo, save, and sync never touch neighbors. |
| Axis-aligned only, no diagonals | Diagonals would need 8 directions per vertex (up to 256 cases). Diagonal rock can be a thick-wall terrain. |
| Every solid edge wall blocks light and movement; singles block nothing | A single is a point with no length. Pillars that block can come with the lighting work. |
| Doors and windows are part of the wall piece ([openings.md](openings.md)) | They can only exist in a wall. |
| `wall_types` per layer, order = draw priority | Same rule as terrain stacks. A secret wall can live on a `gm_only` layer. |

### Sprites

A vertex sprite is 32×32 and **centered on the vertex**, so each arm reaches half an edge. Two neighboring vertices together draw the full edge, the same trick as the dual grid.

```mermaid
flowchart LR
  E[4 edges + corner at a vertex] --> T[Wall types present, by priority]
  T --> M["Per type: mask of its edges (N1 E2 S4 W8)"]
  M --> S["Vertex sprite atlas_t[mask]"]
  C[Single of a type with no edges here] --> Z["Mask 0: the single sprite"]
```

| Decision | Why |
|---|---|
| A single only shows when its type has no edges at that vertex | Once walls connect, the connected piece already covers the corner. |
| A wall with a door has no arm at its vertices, and a straight wall is cut off there; windows change nothing | A door fills its whole tile, a window lies on the wall ([openings.md](openings.md#sprites)). |
| A vertex with nothing draws nothing | Empty floor. |
| Straight pieces (masks 5 and 10) may use a `_variants` sheet later | Long walls repeat those two the most, same idea as [tile-variety.md](tile-variety.md). |

### Atlas: 16 sprites per wall type

One 128×128 PNG (4×4 cells of 32×32), laid out so the pieces join into one picture. The single is in the bottom-left cell.

| | col 0 | col 1 | col 2 | col 3 |
|---|---|---|---|---|
| row 0 | 4 S | 6 E S | 14 E S W | 12 S W |
| row 1 | 5 N S | 7 N E S | 15 all | 13 N S W |
| row 2 | 1 N | 3 N E | 11 N E W | 9 N W |
| row 3 | 0 single | 2 E | 10 E W | 8 W |

Rule for the artist: arms meet the cell border at the same thickness and position in every sprite.

### Rendering

```mermaid
flowchart TD
  C["Piece changed (top, left or corner of cell x,y)"] --> V["Dirty its vertices (2, or 1 for a corner)"]
  V --> R[Rebuild those vertex sprites]
```

| Decision | Why |
|---|---|
| Wall sprites go in one container per layer, above that layer's terrains | Walls cover floor edges in the same layer; layer order still decides the rest. |
| Sprites kept per vertex, not per chunk | Walls are sparse. |
| Placeholder atlas generated from `color` when art is missing | Same code path as real art, as with terrains. |

### Library

Built-in wall types live in `library/wall/walls.json` + PNGs, with the same manifest rules as terrains ([library.md](library.md)). Import checks for 128×128.

### Editing

| Tool | Action |
|---|---|
| Walls panel (W) | Under the Tileset: pick a wall type. The draw tools then act on walls until a terrain is picked. |
| Paint | Drag along grid lines to draw walls (snaps to vertices, steps on the dominant axis). Click without dragging to place a single on the nearest corner. |
| Erase (or right button) | Context-driven, in tiles or walls mode. Over a wall or single (within ¼ tile), the eraser outlines that piece and removes only it; the tile stays. Elsewhere it works on cells: each erased cell loses only its tile (and the props on it); walls and singles around it stay. Rectangle and bucket follow the same rule by where they start: a rectangle started on a wall removes only the walls on its cells, the bucket on a wall removes the whole connected wall (within the view). |
| Rectangle (paint) | Drag between two vertices to outline a room. |
| Bucket (paint) | Not available: walls are lines, there is nothing to fill. |
| Picker (I / Alt) | Picks the wall type of the nearest edge, or of the single on the nearest corner. |

`PaintEdges { layer, edges: Vec<EdgeChange { edge, old, new }> }` is one undo step per drag, like `PaintCells`.

| Eraser decision | Why |
|---|---|
| Hit tolerance ¼ tile from the edge segment or corner, in world units | Matches the sprite thickness at every zoom; singles win over edges at a corner. |
| A drag (freehand or rectangle) keeps the mode it started in | Starting on a wall erases only walls the pointer passes over (sampled every 0.1 tile); starting on a cell erases cells as before. No surprise tile loss mid-drag. |
| Wall-only erase is a plain `PaintEdges` | Nothing else changes, so no `Batch`. |
| Erasing a cell leaves its walls (2026-12-16, Mateus) | Clearing a floor tile next to a wall shouldn't knock down the walls around it; walls go only by erasing them directly. |

## Blocking edges

```mermaid
flowchart LR
  T[Blocking terrain outline] --> O[Edges]
  W[Edge walls] --> O
  O --> M[Merge collinear, per chunk, cached]
  M --> L[Light visibility JS]
  M --> F[Fog visibility Rust]
  M --> V[Move check Rust]
```

Doors and windows change what their edge blocks ([openings.md](openings.md#what-it-blocks)). Edge walls are already grid edges, so they join the terrain outline in `chunk_edges` with no geometry work.

## Later

Per-wall heights for sun shadows.
