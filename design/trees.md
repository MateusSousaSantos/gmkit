# Trees

Built 2026-12-27. Forests painted with the plant brush ([plants.md](plants.md)), on the same system as grass.

## Options

| Option | Result | Verdict |
|---|---|---|
| A. Each tree is a prop | A forest adds hundreds of rows to the layers list and hundreds of saved objects | No. Right for one special tree. |
| B. Forest as a terrain | Cheap, but one flat green mass on the grid | No |
| **C. Painted slots, like grass** | One small number saved per tree, drawn together | **Chosen (Mateus 2026-12-27)** |

## Placement

One slot per cell. A tree's trunk stands somewhere in its cell; the spot, drawing, shade and sway come from a hash of the cell.

```mermaid
flowchart LR
  B[Brush circle] --> C[Free cells whose trunk spot is inside]
  C --> T["Type = noise(cell) among the types in the mix"]
  T --> D{Far enough from every tree?}
  D -- yes --> P[Cell = tree type]
  D -- no --> K[Unchanged]
```

```rust
struct Layer { ..., tree_types: Vec<PlantType>, trees: HashMap<ChunkCoord, TreeChunk> }
struct TreeChunk { slots: [PlantTypeId; 32 * 32] }
```

| Different from grass | Why |
|---|---|
| 1 slot per tile, not 16 | A tree is 1 to 4 tiles wide. |
| Density is the distance between trees: 1.5 to 0.6 × the room both types keep | Trees must not grow through each other. |

## Look

`library/trees/trees.json` lists the types ([library.md](library.md#tree-manifest)). Oak, Birch, Pine, Maple, Dead Tree and Bush ship with placeholder art, to redraw.

The wind is the one grass uses (`canvas/wind.ts`). Seen from above a tree does not bend: its crown shifts by whole pixels, patches of leaves rustle, and gusts lighten the crowns they cross. Low plants move less. Shift+F stills them.

## Rendering

```mermaid
flowchart LR
  T[Tiles + grass] --> K[Trunks] --> W[Walls, props, particles] --> C[Crowns] --> L[Light multiply] --> R[Weather]
```

| Decision | Why |
|---|---|
| Crowns seen from above | All art is top-down. |
| Crowns over props, trunks under them | Things stand in the forest, not on it. |
| One mesh per layer over the visible chunks, low trees first, then by y | Crowns cross chunk edges and must sort together. |
| Sun shadows go into the sun's mask ([lighting.md](lighting.md#sun)) | They follow the time of day and never stack. Like all shadows, they show with the lighting preview. |
| One shadow per tree: a thin trunk, then the crown's outline once, longer as the sun drops. A `cone` tree narrows to a tip in tiers | It reads as a standing tree. Sweeping the outline from trunk to end made a ribbed slab (Mateus rejected it). |
| Shadow edges soften with distance from the trunk, at the same rate as walls | One rule for every shadow. The distance to each crown's outline is worked out on load, so any softness costs one lookup. |
| Crowns are cut out of the sun's mask last | They are the tallest thing on the map, so nothing shades them. |
| Shift+T hides crowns; picking a tree to paint shows them again | The ground under a forest must stay editable, and painting must be visible. |
| Trunks do not block light or movement | Thousands of light blockers are costly. |

Code: `canvas/trees.ts` (`TreePass`: meshes, shaders), `map/trees.ts` (placement).

## Later

Crowns opening in a circle around tokens (needs tokens, [play-mode.md](play-mode.md)); trunks that block light near a lamp.
