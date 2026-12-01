# GM Kit

Tauri + React + PixiJS map editor. Design spec lives in [`../design`](../design/README.md).

```sh
pnpm install
pnpm tauri dev          # run the app
cd src-tauri && cargo test
```

## Controls

| Input | Action |
|---|---|
| Left drag | Paint selected tile (one undo step per stroke) |
| Right drag | Erase |
| Middle drag, or Space + left drag | Pan |
| Wheel | Zoom at cursor (0.1×–4×) |
| B / E | Paint / Erase tool |
| Ctrl+Z, Ctrl+Y (or Ctrl+Shift+Z) | Undo / Redo |

## Code map

| Path | Role |
|---|---|
| `src-tauri/src/map.rs` | Map, Layer, 32×32 Chunk, coords |
| `src-tauri/src/command.rs` | `Command`: prepare (validate + fill old state), apply, inverse |
| `src-tauri/src/editor.rs` | Undo/redo stacks, save/load `map.ron` |
| `src-tauri/src/lib.rs` | Tauri commands and `map:command` / `map:snapshot` events |
| `src/map/` | TS types, map mirror, Tauri API |
| `src/canvas/MapView.ts` | Pixi scene: camera, chunk culling + pooling, grid |
| `src/canvas/MapCanvas.tsx` | Pixi host and input (optimistic strokes, rollback on reject) |
