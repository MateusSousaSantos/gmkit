# GM Kit

Tauri + React + PixiJS map editor. Design spec lives in [`../design`](../design/README.md).

```sh
pnpm install
pnpm tauri dev          # run the app
cd src-tauri && cargo test
```

## Built-in terrains

Listed in `src-tauri/library/terrain/terrains.json`, with their PNGs in the same folder. To add one, append an entry (`id`, `name`, `file`, `tag`, optional `color` and wall flags) and drop in the 128×128 standard dual grid sheet, then restart `pnpm tauri dev`. Details: [design/library.md](../design/library.md#terrain-manifest).

## Controls

| Input | Action |
|---|---|
| Left drag | Paint selected terrain (one undo step per stroke) |
| Right drag | Erase |
| Middle drag, or Space + left drag | Pan |
| Wheel | Zoom at cursor (0.1×–8×) |
| B / E | Paint / Erase tool |
| Ctrl+Z, Ctrl+Y (or Ctrl+Shift+Z) | Undo / Redo |
| Right-click a terrain swatch | Import a 128×128 PNG atlas (standard 4×4 dual grid sheet of 32px tiles) into the shared library and assign it |
| Edges button | Debug overlay of blocking edges (red = light and move, yellow = light, blue = move) |

## Code map

| Path | Role |
|---|---|
| `src-tauri/src/map.rs` | Map, Layer, terrains, 32×32 Chunk, coords |
| `src-tauri/src/command.rs` | `Command`: prepare (validate + fill old state), apply, inverse |
| `src-tauri/src/editor.rs` | Undo/redo stacks, save/load `map.ron` |
| `src-tauri/src/edges.rs` | Blocking edges from wall terrains |
| `src-tauri/src/library.rs` | Shared image library in the app data folder |
| `src-tauri/src/lib.rs` | Tauri commands and `map:command` / `map:snapshot` events |
| `src/map/` | TS types, map mirror, Tauri API |
| `src/canvas/dualgrid.ts` | Dual grid math, atlas slicing, placeholder atlases |
| `src/canvas/MapView.ts` | Pixi scene: camera, chunk culling + pooling, grid, edge overlay |
| `src/canvas/MapCanvas.tsx` | Pixi host and input (optimistic strokes, rollback on reject) |
| `src/TerrainSwatch.tsx` | Toolbar terrain button with atlas preview |

## Placing one tile

What happens on a left click with the Paint tool (freehand) on an unlocked layer. Rectangle and bucket differ only in when cells are painted (on release, or all at once on press).

```mermaid
sequenceDiagram
  actor U as User
  participant C as MapCanvas.tsx
  participant M as MapMirror
  participant V as MapView
  participant L as LightPass
  participant R as Rust (lib.rs / Editor)

  U->>C: pointerdown
  C->>C: stroke = {layer, terrain, cells}
  C->>M: set(layer, x, y, terrain)
  Note over C: remembers old value per cell for rollback
  M->>V: cell(layer, x, y)
  V->>V: redraw 4 display tiles (dual grid)
  U->>C: pointermove (more cells via line(), same path)
  U->>C: pointerup
  C->>R: invoke("apply", PaintCells)
  R->>R: prepare: layer, lock, terrain checks; real old values; drop no-ops
  R->>R: apply to chunks, push undo, clear redo
  R-->>M: event map:command (prepared cmd)
  M->>M: set each cell (already equal: no cell events)
  M->>V: applied → edge overlay stale
  M->>L: applied → light edges + shafts stale
  alt rejected (locked layer, unknown terrain)
    R-->>C: Err
    C->>M: set old values back (redraws)
  end
```

| Decision | Why |
|---|---|
| Mirror is painted before Rust answers | No input lag while dragging. |
| One `PaintCells` per stroke, sent on release | One undo step per stroke; one IPC call. |
| Rust fills `old` itself | The view's `old` can be stale; undo must use the truth. |
| Echo goes through the same `mirror.apply` | Undo, redo and other views use the one path; the echo costs nothing since values already match. |

### Dual grid redraw (`MapView.onCell`)

A data cell is a corner of 4 display tiles, so one painted cell redraws 4 sprite stacks.

```mermaid
flowchart TD
  A["cell (x, y) changed"] --> B["tilesTouching: (x,y) (x+1,y) (x,y+1) (x+1,y+1)"]
  B --> C{display chunk view exists?}
  C -- no, on screen --> D["dirty → next tick cull() builds the chunk view"]
  C -- yes --> E["drawTile: 4 corner cells → terrain priority (layer stack)"]
  E --> F["tileParts: one [priority, mask] per terrain, bottom up"]
  F --> G["ChunkView.setTile: one sprite per priority group"]
  G --> H{"mask = 15 (full tile)?"}
  H -- yes --> I["pickTile: variant + flip from hash(x, y, seed)"]
  H -- no --> J["atlas tile by mask"]
```

Noise tint needs no per-tile work: it is a shader filter on the whole layer container.

### Side effects

| System | Reaction | When |
|---|---|---|
| Rust chunks (`Layer::set`) | Creates the 32×32 chunk on first paint, drops it when empty | `apply` |
| Undo / redo | Stroke pushed as one command, redo cleared | `apply` |
| Edge overlay | Refetches `blocking_edges` | Next frame, only if Edges is on |
| Lighting | Clears cached `light_edges` (thick walls block light) and rebuilds area light shafts (openings depend on `blocks_light` terrains) | Next frame, only if the light pass is visible |
| Areas, roofs, lights | Nothing (erasing removes walls and lights on the cell, see `paint` in MapCanvas) | |
| Disk | Nothing; saving is manual (Save button) | |

Undo (Ctrl+Z) runs `Editor::undo`, which applies the inverse `PaintCells` and emits it as `map:command`; from there it follows the same mirror → MapView path, and this time the cell events fire.
