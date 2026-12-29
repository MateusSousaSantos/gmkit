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
  props/<category>/props.json  #   prop manifest of one category, see below
  props/<category>/<file>.png  #   id builtin:props/<manifest id>
  props/<category>/normals/    #   <file>_n.png normal maps (normal-maps.md)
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

## Prop manifests

Built-in props ([hierarchy.md](hierarchy.md)) are sorted into category folders. Each `props/<category>/` holds its images, their normal maps in `normals/`, and a `props.json`. A new category is a new folder with a manifest; no code.

```json
{
  "category": "furniture", "group": "Beds", "groupColor": "#f9a8d4", "theme": "indoor", "tags": ["furniture"],
  "props": [
    { "id": "stool", "name": "Stool", "file": "stool.png", "width": 17, "height": 17 },
    { "id": "bed", "name": "Bed", "variants": [
      { "id": "bed_1", "name": "1", "file": "bed_1.png", "width": 26, "height": 53 },
      { "id": "bed_frame", "name": "Frame", "file": "bed_frame.png", "width": 29, "height": 54 }
    ] }
  ]
}
```

| Category field | Required | Meaning |
|---|---|---|
| `group` | yes | Heading in the Props tab. |
| `groupColor` | no | `#rrggbb` placeholder while an image is missing. Default gray. |
| `category`, `theme`, `tags` | no | For filtering; passed to the UI, which doesn't use them yet. |
| `castsShadows` | no | Default `true`. Copied onto placed objects as `blocks_light` ([hierarchy.md](hierarchy.md#prop-shadows)). |

| Prop field | Required | Meaning |
|---|---|---|
| `id` | yes | Slug, as for terrains, unique across all categories. Library id is `builtin:props/<id>`. |
| `name` | yes | Shown on the card. |
| `file`, `width`, `height` | these or `variants` | The PNG and its size on the map in px, 32 per tile, up to 2048. |
| `variants` | these or `file` | Looks of the same prop, in picker order; the first is the default. Each has `id`, `name`, `file`, `width`, `height`. |
| `castsShadows` | no | Overrides the category's. |
| `light` | no | Default light, below. |
| `particles` | no | Default particles ([particles.md](particles.md#effects-manifest)). |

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
| One folder and manifest per category (Mateus 2026-12-29) | A category's art and data stay together, and what its props share is written once. |
| The category folder is not part of the id | A prop can move to another category without breaking the maps that use it. |
| A folder without a `props.json` is skipped | Art can be dropped in before its manifest is written. |
| `width` and `height` are the size on the map; the image is scaled to them | The size is known before the image loads. They normally equal the PNG's size. |
| Each variant is its own library entry `builtin:props/<prop>/<variant>`, with `variant_of` = the prop's id; the prop entry lists `prop_variants` | A placed object keeps a plain sprite id, so drawing, saving and undo don't change; switching variant is an `EditObject` on `sprite`. |
| Variants share the prop's name, group, shadow and light | They are the same thing in another look; only the image and its size differ. |
| The Props tab lists manifest props by `group`, A to Z; Import adds a PNG to the user library as a prop | Same as terrains: shipped art by manifest, the user's own by hash. |

Particle effect presets have their own manifest, `effects/effects.json`, described there.

## Atlas format

A terrain atlas is a 128×128 PNG: the standard 4×4 dual grid sheet of 32×32 tiles. The cell layout is in [dual-grid.md](dual-grid.md#several-terrains). Import checks the size by reading the PNG header; it does not check the layout.

## Flows

```mermaid
sequenceDiagram
  participant UI as Toolbar / MapView
  participant R as Rust Library
  participant D as Disk
  Note over R,D: Startup
  R->>D: Read terrains.json, walls.json, each props/<category>/props.json (+ _variants, normals/), read library.ron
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
