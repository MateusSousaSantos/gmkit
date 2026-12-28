# Tile Library

All images (terrain atlases now, props later) live in one library shared by every map. Maps store only ids; they never contain image files.

## Sources

```
gmkit/src-tauri/library/       # built-in: in the repo, bundled with the app, read-only
  terrain/terrains.json        #   terrain manifest, see below
  terrain/<file>.png           #   id builtin:terrain/<manifest id>
  wall/walls.json              #   wall type manifest, see below
  wall/<file>.png              #   id builtin:wall/<manifest id>
  openings/openings.json       #   door and window manifest (openings.md)
  openings/<file>.png          #   sheets; id builtin:openings/<manifest id>
  grass/grass.json             #   grass manifest, see below
  grass/<file>.png             #   id builtin:grass/<manifest id>
  trees/trees.json             #   tree manifest, see below
  trees/<file>.png             #   id builtin:trees/<manifest id>
  props/props.json             #   prop manifest, see below
  props/<file>.png             #   id builtin:props/<manifest id>
<app data>/library/            # user imports (Windows: %APPDATA%\com.msantos.gmkit\library)
  library.ron                  #   LibraryId → { name, kind: TerrainAtlas | WallAtlas | Prop | NormalMap, file }
  <sha256>.png                 #   id = the hex hash
```

| Decision | Why |
|---|---|
| Built-in art is versioned with the code and bundled as Tauri resources | Default terrains look right on every install, and the art is saved and reviewed with the code. |
| Built-in ids are names, not hashes | Redrawing `grass.png` updates every map that uses it. |
| Terrains, walls, doors and windows, grass, trees and props each need a manifest entry | An entry carries data an image can't (name, tag, color, a prop's light). |
| User import ids are the content hash | Importing the same PNG twice is a no-op, and the id is the same on every machine. |
| `library.ron` is written to a temp file, then renamed | Same crash safety as map saves. |

## Terrain manifest

`terrain/terrains.json` lists the built-in terrains. Adding a terrain is one entry plus its PNG; no code.

```json
[
  { "id": "grass", "name": "Grass", "file": "grass.png", "tag": "natural", "color": "#4f9a48" },
  { "id": "wall", "name": "Wall", "file": "wall.png", "tag": "house", "color": "#3b3430", "blocks_light": true, "blocks_move": true }
]
```

| Field | Required | Meaning |
|---|---|---|
| `id` | yes | Stable slug (`a-z`, `0-9`, `-`, `_`). Library id is `builtin:terrain/<id>`. Never rename: maps reference it. |
| `name` | yes | Shown in the toolbar. |
| `file` | yes | PNG next to the manifest. May be missing while art is in progress. |
| `tag` | no | Group in the toolbar, e.g. `natural`, `city`, `house`. |
| `color` | no | `#rrggbb` fallback while the atlas is missing. Default gray. |
| `blocks_light`, `blocks_move` | no | Makes it a wall ([walls.md](walls.md)). Default `false`. |

| Decision | Why |
|---|---|
| Manifest order is the default draw priority, bottom to top | Same rule as layers and terrain stacks. |
| New layers get the whole manifest as their terrain stack | Every shipped terrain is available without setup. |
| Opening a saved map appends manifest terrains its layers lack (matched by library id) | New terrains reach old maps. They go on top; existing order and painted cells are untouched. |
| Invalid manifest (bad JSON, unknown field, bad id or color, duplicate id) stops the app at startup with the file and reason | It is developer-maintained; failing loudly beats silently missing terrains. |
| JSON, not RON | Easy to edit by hand or generate from art tools. |

## Wall manifest

`wall/walls.json` lists the built-in wall types with the fields `id`, `name`, `file`, `tag`, `color`, under the same rules as the terrain manifest. New layers get every wall type, and saved maps gain missing ones on load. A wall atlas is 128×128 (layout in [walls.md](walls.md#atlas-16-sprites-per-wall-type)).

## Door and window manifest

`openings/openings.json`, described in [openings.md](openings.md#sprites). New layers get every type, and saved maps gain missing ones on load.

## Grass manifest

`grass/grass.json` lists the grass types with the fields `id`, `name`, `file`, `color`, under the same rules as the terrain manifest. New layers get every type, and saved maps gain missing ones on load. A sheet is one row of 32×32 cells, one drawing per cell ([grass.md](grass.md#look)).

## Tree manifest

`trees/trees.json` lists the tree types ([trees.md](trees.md)) with the fields `id`, `name`, `file`, `color`, under the same rules as the grass manifest, plus:

| Field | Meaning |
|---|---|
| `trunk` | Optional 32×32 image, the trunk at its center. |
| `space` | Room kept around the trunk, tiles. |
| `height` | Tiles: shadow length, sway, and which crowns are on top. |
| `cone` | Optional, `true` for firs: the shadow narrows to a tip. |

A sheet is one row of square crown drawings, each as wide as the image is tall, with the trunk at the center.

## Prop manifest

`props/props.json` lists the built-in props ([hierarchy.md](hierarchy.md)): `id`, `name`, `file`, `tag`, `color` under the same rules as the terrain manifest, plus an optional `size`, default `light`, `blocks_light` and `variants`.

```json
[
  { "id": "crate", "name": "Crate", "file": "crate.png", "tag": "storage", "color": "#8a6a40", "blocks_light": true },
  { "id": "brazier", "name": "Brazier", "file": "brazier.png", "tag": "light", "light": { "bright": 3, "dim": 7, "color": "#ffa040", "anim": "Flicker" } },
  { "id": "edo-bed", "name": "Edo Bed", "tag": "bedroom", "size": [1, 2], "variants": [
    { "id": "blue", "name": "Blue", "file": "Edo Bed - Blue.png", "color": "#4a6a8a" },
    { "id": "red", "name": "Red", "file": "Edo Bed - Red.png", "color": "#8a3a3a" }
  ] }
]
```

| Field | Required | Meaning |
|---|---|---|
| `file` | `file` or `variants` | The prop's PNG. |
| `size` | no | `[w, h]` in tiles. Default: the PNG's size at 32 px per tile. |
| `blocks_light` | no | Default `false`. Copied onto placed objects: the prop casts a shadow ([hierarchy.md](hierarchy.md#prop-shadows)). |
| `variants` | `file` or `variants` | Looks of the same prop, in picker order; the first is the default. Each has `id` (slug), `name`, `file`, optional `color` (picker swatch and fallback; default the prop's). |

| `light` field | Required | Meaning |
|---|---|---|
| `bright`, `dim` | yes | Radii in tiles, `0 ≤ bright ≤ dim ≤ 60`. |
| `offset` | no | `[x, y]` tiles from the prop's center, before its turn and scale. Default `[0, 0]`. |
| `color` | no | `#rrggbb`. Default `#ffb060`. |
| `intensity` | no | `0`–`1`. Default `1`. |
| `anim` | no | `None`, `Flicker` or `Pulse`. Default `None`. |
| `shadows` | no | Default `true`. |

| Decision | Why |
|---|---|
| Without `size`, a prop's PNG size is its size on the map, 32 px per tile, any size | A table can be 64×32; nothing to declare. |
| `size` scales the image to whole tiles | Bought art comes at other resolutions (a 100×200 bed is 1×2 tiles). |
| Each variant is its own library entry `builtin:props/<prop>/<variant>`, with `variant_of` = the prop's id; the prop entry lists `prop_variants` | A placed object keeps a plain sprite id, so drawing, saving and undo don't change; switching variant is an `EditObject` on `sprite`. |
| Variants share the prop's name, tag, size and light | They are the same thing in another color or material; only the image differs. |
| The Props tab lists manifest props by tag; Import adds a PNG to the user library as a prop | Same as terrains: shipped art by manifest, the user's own by hash. |

A `normals/<file>_n.png` beside a prop's or variant's image is its normal map ([normal-maps.md](normal-maps.md)).

The shipped crate, barrel, table and brazier PNGs are placeholders to redraw.

A prop may also give default `particles` ([particles.md](particles.md#effects-manifest)). Particle effect presets have their own manifest, `effects/effects.json`, described there.

## Atlas format

A terrain atlas is a 128×128 PNG: the standard 4×4 dual grid sheet of 32×32 tiles. The cell layout is in [dual-grid.md](dual-grid.md#several-terrains). Import checks the size by reading the PNG header; it does not check the layout.

## Flows

```mermaid
sequenceDiagram
  participant UI as Toolbar / MapView
  participant R as Rust Library
  participant D as Disk
  Note over R,D: Startup
  R->>D: Read terrains.json, walls.json, props.json (+ _variants, normals/), read library.ron
  Note over UI,D: Import (right-click a terrain swatch)
  UI->>R: library_import(path, TerrainAtlas)
  R->>D: Check 128×128, hash, copy <hash>.png, update library.ron
  R-->>UI: LibraryId
  UI->>R: apply EditTerrain { atlas: id } (undoable)
  Note over UI,D: Render
  UI->>R: library_read(id)
  R->>D: Read file
  R-->>UI: PNG bytes
  UI->>UI: Blob → ImageBitmap → texture → 16 tiles, cached per id
```

| Decision | Why |
|---|---|
| Rust is the only code that touches library files | One place for paths and checks; the webview needs no file-system permissions. |
| Images go to the UI as raw bytes over IPC, fetched once per session | No asset protocol or scope config; each atlas is read once. |
| A missing or broken atlas falls back to the terrain's `color` | Maps always open and paint, even before the art exists or on a machine without a user import. |
| Importing is not undoable; assigning an atlas is | Library contents are not map history. Undoing an assignment never deletes the file. |

## Tauri API

| Command | Returns |
|---|---|
| `library_list` | Every entry, built-in and user, keyed by id |
| `library_import(path, kind)` | The id; errors if not a PNG or a terrain atlas is not 128×128 |
| `library_read(id)` | PNG bytes |

## Open questions

- A library browser to pick any entry for a terrain (today: right-click imports a file; built-ins are used by name).
- Rename and delete for user entries, and what happens to maps that still reference a deleted id.
- Map export: copy the user entries a map references into the export, and import them on open.
