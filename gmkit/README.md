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
