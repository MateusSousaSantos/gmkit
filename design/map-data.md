# Map Data & Storage

## Model

```rust
struct Map    { id, name, layers: Vec<Layer>, lights: Vec<Light>, tokens: Vec<Token>, assets: AssetTable }
struct Layer  { id, name, visible, opacity, gm_only, tiles: HashMap<ChunkCoord, Chunk>, props: Vec<Prop> }
struct Chunk  { tiles: [Option<TileId>; 32 * 32] }
struct Prop   { id, asset: AssetId, pos: Vec2, rotation, scale, z, blocks_light: Option<Shape> }
```

| Decision | Why |
|---|---|
| Tiles stored in 32×32 chunks, keyed by `ChunkCoord(i32, i32)` | Map is unbounded; only painted areas cost memory. 32 keeps chunk count low and one chunk ≈ one draw batch. |
| Chunk created on first paint, dropped when all cells are `None` | No visible border; map bounds are just the set of existing chunks. |
| Props are free-positioned (`Vec2`), not grid-locked | Furniture and decor need sub-tile placement and rotation. Snapping is an editor option, not a data rule. |
| Assets referenced by `AssetId` through an `AssetTable` | Map files stay small; one image can be used thousands of times. |

## Coordinates

```mermaid
flowchart LR
  W[World px] -- "/ tile_size" --> T[Tile coord]
  T -- "div_euclid(32)" --> C[ChunkCoord]
  T -- "rem_euclid(32)" --> L[Local index]
```

`div_euclid`/`rem_euclid` keep negative coordinates correct, so the map grows in every direction.

## Storage

```
my-map/
  map.ron        # or map.bin
  assets/        # images referenced by AssetTable
```

| Decision | Why |
|---|---|
| A map is a folder | Copyable and shareable as one unit; assets travel with it. |
| RON during prototype, bincode later if size/speed hurts | RON is readable and diffable while the format changes; serde makes the switch cheap. |
| Save is explicit plus autosave to `map.autosave.ron` | Avoids corrupting the main file on crash. |

```mermaid
flowchart TD
  Save[Save request] --> Ser[serde serialize]
  Ser --> Tmp[Write map.ron.tmp]
  Tmp --> Rename[Atomic rename to map.ron]
  Load[Open map] --> Read[Read map.ron] --> De[Deserialize] --> Emit[Emit full snapshot to views]
```

## Open questions

- Homepage thumbnails: render on save, or lazily on first listing?
- Asset import: copy into the map folder, or a shared library across maps?
