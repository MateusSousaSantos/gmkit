# Map Data & Storage

## Model

```rust
struct Map    { id, settings: MapSettings, layers: Vec<Layer>, lights: Vec<Light>, tokens: Vec<Token> } // settings: map-settings.md
struct Layer  { id, name, visible, opacity, gm_only, terrains: Vec<Terrain>, tiles: HashMap<ChunkCoord, Chunk>, walls: Vec<WallSegment>, props: Vec<Prop> }
struct Chunk  { cells: [Option<TerrainId>; 32 * 32] }   // data grid; drawn via dual grid, see dual-grid.md
struct Prop   { id, asset: LibraryId, pos: Vec2, rotation, scale, z, blocks_light: Option<Shape> }
```

| Decision | Why |
|---|---|
| Tiles stored in 32×32 chunks, keyed by `ChunkCoord(i32, i32)` | Map is unbounded; only painted areas cost memory. 32 keeps chunk count low and one chunk ≈ one draw batch. |
| Chunk created on first paint, dropped when all cells are `None` | No visible border; map bounds are just the set of existing chunks. |
| Props are free-positioned (`Vec2`), not grid-locked | Furniture and decor need sub-tile placement and rotation. Snapping is an editor option, not a data rule. |
| Images referenced by `LibraryId` from the shared library ([library.md](library.md)) | Map files stay small; one image serves every map. |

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
```

| Decision | Why |
|---|---|
| A map is a folder | Room for autosave and thumbnails next to `map.ron`; a shared export bundles the library files it uses. |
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
