# Rendering

PixiJS v8, WebGL2 first. Pixi mirrors map state; it never decides it.

## Scene graph

```mermaid
flowchart TD
  Stage --> World[World container: camera transform]
  Stage --> Screen[Screen-space UI]
  World --> Layers[One Container per Layer]
  Layers --> Chunks[One Container per visible chunk]
  Layers --> Props[Props container, sortableChildren by z]
  World --> Tokens
  World --> LightPass[Light / fog sprite]
```

| Decision | Why |
|---|---|
| One container per layer, mapped by layer id | Reorder is a child swap; opacity/visibility are container props. |
| One container per chunk, tiles as sprites from a texture atlas | Pixi batches a whole chunk in few draw calls; a repaint rebuilds one chunk only. |
| Camera = transform on the World container | Pan/zoom is one matrix; no per-sprite updates. |

## Chunk streaming

```mermaid
flowchart LR
  Cam[Camera changed] --> VR[Visible rect + 1 chunk margin]
  VR --> Need[Needed ChunkCoords]
  Need --> New[Missing → build from mirror]
  Need --> Old[No longer visible → destroy / pool]
```

| Decision | Why |
|---|---|
| Frontend keeps a full map mirror; only visible chunks get display objects | Memory of the data is small; display objects are the expensive part. |
| One chunk margin | Avoids pop-in while panning. |
| Destroyed chunk containers go to a pool | Panning a large map doesn't churn GPU memory. |
| At low zoom, cache each chunk with `cacheAsTexture` | Thousands of tiles become a handful of quads. |

## Camera

- Pan: middle-drag or space+drag. Zoom: wheel, anchored on cursor.
- Zoom range clamped (e.g. 0.1×–4×). No pan bounds, since the map is infinite.
- Screen↔world conversion lives in one helper used by all tools.

## Open questions

- Tile size fixed per map (e.g. 70px), or per tileset?
- Grid: square only for prototype; hex later?
