# Plants

Built 2026-12-27. One round brush paints grass and trees, together or apart (Mateus). What is special to each kind is in [grass.md](grass.md) and [trees.md](trees.md).

```mermaid
flowchart LR
  B[Brush circle<br/>mix, size, density] --> G[Grass in the mix:<br/>4×4 slots per tile]
  B --> T[Trees in the mix:<br/>1 slot per tile]
  G --> C[PaintPlants, one undo step]
  T --> C
```

| Shared | Kept apart | Why apart |
|---|---|---|
| Mix, Size, Density, stroke, eraser, picker, undo | Slot grid | A tuft is a quarter tile wide, a tree up to 4 tiles. |
| Type data, `PaintPlants`, save text, position from a hash of the slot | Meaning of density: share of slots filled, or distance between trees | Tufts may touch; trees must not grow through each other. |
| Wind (`canvas/wind.ts`) | Drawing | Tufts bend and lie on the ground; crowns shift and cover everything. |

```rust
type PlantTypeId = u8;                      // unique within its layer and kind, 0 = none
struct PlantType { id, name, atlas, color }
struct Layer { ..., grass_types: Vec<PlantType>, grass, tree_types: Vec<PlantType>, trees }
Command::PaintPlants { layer, grass: Vec<PlantChange<SlotCoord>>, trees: Vec<PlantChange<TileCoord>> } // (pos, old, new)
```

Each chunk is saved as run-length text: a letter per type, `.` = empty, so a layer holds at most 52 types of each kind.

## Editor

A Plants section in the Tiles tab (T): swatches of every grass and tree, **Size** (radius, 0.5–10 tiles) and **Density**. Right-drag erases, the pointer shows the brush circle.

| Decision | Why |
|---|---|
| Click picks one plant; Ctrl + click adds or removes it from the mix | Click works as for terrains and walls, and leaving a big mix takes one click. The last plant stays, so the brush always has something to paint. |
| Soft noise chooses among the types of a kind | Each type gathers in patches and groves instead of an even speckle. |
| Erase removes the kinds in the mix, every type of them | With only a tree picked, felling a forest leaves its grass, and the reverse. |
| The picker takes the tree covering the pointer, else the nearest tuft | It takes what is seen on top. |
| Painting again replaces grass, but only fills free room between trees | Grass is ground; a second pass adds bushes without losing the oaks. |
| Erasing a tile erases its grass and tree, in the same undo step | Matches objects. |
| Free brush only: Rectangle and Bucket are off | A later "fill this terrain" action fits better. |

Code: `map/plants.ts` (stroke, edits, picker), `map/slots.ts` (hash, noise, save text), `tabs/PlantSwatch.tsx`.

## Later

One-click mixes (woodland, taiga, meadow).
