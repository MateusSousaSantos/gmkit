# Map Data & Storage

## Model

```rust
struct Map    { settings: MapSettings, layers: Vec<Layer>, areas: Vec<Area>, area_cells: HashMap<ChunkCoord, AreaChunk>, play_area: HashMap<ChunkCoord, PlayChunk>, characters: Vec<Character>, looks: Vec<Look> } // + id counters; settings: map-settings.md, areas: areas.md, play_area: fog-barrier.md; characters: tokens.md; looks: play.md
struct Layer  { id, name, visible, opacity, gm_only, locked, terrains: Vec<Terrain>, tiles: HashMap<ChunkCoord, Chunk>, wall_types, walls, opening_types, grass_types, grass, tree_types, trees, objects: Vec<MapObject> } // grass, trees: plants.md, objects: hierarchy.md
struct Chunk  { cells: [Option<TerrainId>; 32 * 32] }   // data grid; drawn via dual grid, see dual-grid.md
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
<maps folder>/my-map/   # see home.md
  map.ron        # or map.bin
  thumb.png      # home gallery picture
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
