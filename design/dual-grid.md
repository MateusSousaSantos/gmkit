# Dual Grid Tiles

Terrain is painted on a **data grid** and drawn on a **display grid** offset by half a tile. Each display tile looks at the 4 data cells at its corners and picks 1 of 16 sprites. A terrain needs 16 tiles instead of a 47-tile blob set, and painting stays one cell at a time.

```
data cells     the display tile centered on their shared corner
┌───┬───┐      reads TL=A TR=A BL=B BR=A
│ A │ A │      A (higher priority) draws mask 0b1011
├───┼───┤      B (lower) draws mask 0b1111 underneath
│ B │ A │
└───┴───┘
```

## Model

The stored data barely changes: a cell holds a terrain instead of a tile.

```rust
type TerrainId = u16;                                          // unique within its layer
struct Chunk   { cells: [Option<TerrainId>; 32 * 32] }        // the data grid, unchanged shape
struct Terrain { id: TerrainId, name, atlas: Option<LibraryId>, color: u32, blocks_light: bool, blocks_move: bool, tag }
struct Layer   { ..., terrains: Vec<Terrain> }                // order = draw priority, 0 = bottom
```

| Decision | Why |
|---|---|
| Store terrain per data cell, derive display tiles at render time | Undo, save, and sync stay simple: no autotile bookkeeping and no neighbor rewrites in commands. |
| Each layer has its own terrain stack | A floor layer and a wall layer can order their terrains independently. Ids only need to be unique inside the layer. |
| `terrains` order is draw priority | Same rule as layers (`Vec` order = render order). Reordering is a later command. |
| `atlas: None` falls back to `color` | Placeholder terrains work before any art exists. |
| Blocking flags make a terrain a thick wall | See [walls.md](walls.md). |
| Every tiled layer is a terrain layer | Single loose tiles (rugs, cracks) are props, not tiles. One paint model. |

## Library

Atlases come from the tile library shared by all maps; see [library.md](library.md). A layer's `Terrain` keeps its own name and color and points at an atlas by `LibraryId`, so a missing atlas only costs the art, never the map.

## Display tile

Display tile `(x, y)` sits at world `((x - ½)·T, (y - ½)·T)`. Its corners are data cells:

| Corner | Data cell | Bit |
|---|---|---|
| TL | `(x-1, y-1)` | 1 |
| TR | `(x, y-1)` | 2 |
| BL | `(x-1, y)` | 4 |
| BR | `(x, y)` | 8 |

A single painted cell covers exactly its own square, because it is the shared corner of 4 display tiles. So the grid, the hover outline, and painting stay aligned to the data grid.

## Several terrains

```mermaid
flowchart LR
  C[4 corner terrains] --> P[Distinct terrains, sorted by priority]
  P --> M["For each terrain t: mask = corners with priority ≥ t"]
  M --> S[Sprite atlas_t mask, drawn bottom → top]
```

| Decision | Why |
|---|---|
| Mask uses "priority ≥ t", not "== t" | Lower terrains fill in under higher ones. A transparent edge on a higher terrain shows the terrain below, never a hole. |
| At most 4 sprites per display tile | One per distinct corner terrain; usually 1. |
| Atlas is the standard 4×4 dual grid sheet of 32×32 sprites (128×128 px), layout below | Its tiles join into one seamless shape, so artists draw it as a single picture. The code maps mask → cell. |

Corner masks per atlas cell (TL=1, TR=2, BL=4, BR=8):

| | col 0 | col 1 | col 2 | col 3 |
|---|---|---|---|---|
| row 0 | 4 BL | 10 TR BR | 13 TL BL BR | 12 BL BR |
| row 1 | 9 TL BR | 14 TR BL BR | 15 all | 7 TL TR BL |
| row 2 | 2 TR | 3 TL TR | 11 TL TR BR | 5 TL BL |
| row 3 | 0 empty | 8 BR | 6 TR BL | 1 TL |

## Rendering changes

```mermaid
flowchart TD
  Paint["Cell (x,y) changed"] --> Four["Dirty display tiles (x,y) (x+1,y) (x,y+1) (x+1,y+1)"]
  Four --> Chunks[Their display chunks: 1, 2 or 4]
  Chunks --> Rebuild[Recompute those tiles' sprites]
```

| Decision | Why |
|---|---|
| Display chunks use the same 32×32 coords as data chunks | Culling and pooling code stays the same. Column/row 0 of a display chunk reads the neighbor data chunk. |
| A display chunk is drawn if its data chunk or the one left, above, or up-left exists | The half-tile overhang of edge cells must render. |
| Each chunk view holds one sub-container per terrain, in priority order | Draw order is container order. Each container batches on one atlas texture. |
| Placeholder atlases generated at load: 16 quadrant patterns in the terrain color | Same code path as real art. |

## Migration from the current build

| Area | Removed | Added / changed |
|---|---|---|
| `map.rs` | `TileId` | `TerrainId`, `Terrain`, `Layer.terrains` (new layers seeded with placeholder terrains, `#[serde(default)]`) |
| `library.rs` (new) | — | Built-in + user library, see [library.md](library.md). |
| `command.rs` | — | `PaintTiles` keeps its shape, renamed `PaintCells`, validated against the layer's terrains. `EditTerrain` replaces a terrain (used to assign an atlas). Adding/reordering terrains comes later. |
| Save format | — | `terrains` per layer in `map.ron`. Old files load with the default terrain set. |
| `MapView.ts` | `PLACEHOLDER_TILES`; one tinted sprite per cell in `ChunkView`; `TILE_SIZE = 64` | `dualgrid.ts` (corner sampling, mask, dirty display tiles), per-terrain sub-containers, atlas textures loaded from the library, `TILE_SIZE = 32` with nearest-neighbor textures |
| `MapCanvas.tsx` | — | None. Strokes still paint data cells. |
| Toolbar | Hard-coded color swatches | Swatches from the active layer's terrains (atlas preview, or color) |
