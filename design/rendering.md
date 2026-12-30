# Rendering

PixiJS v8, WebGL2 first. Pixi mirrors map state; it never decides it.

## Scene graph

```mermaid
flowchart TD
  Stage --> World[World container: camera transform]
  Stage --> Screen[Screen-space UI]
  World --> Layers[One Container per Layer]
  Layers --> Chunks[One Container per visible chunk]
  Layers --> Grass[One grass mesh per visible chunk, grass.md]
  Layers --> Trees[Tree trunks below walls, crowns above particles, trees.md]
  Layers --> Props[Props container, in object list order]
  Layers --> Fx[Lit particles, per layer above props]
  World --> LightPass[Light / fog sprite]
  World --> Glow[Glow particles, then roofs]
  World --> Weather[Weather quad, particles.md / weather.md]
  World --> Barrier[Fog barrier quad, fog-barrier.md]
  World --> Tokens[Tokens, unlit, tokens.md]
```

| Decision | Why |
|---|---|
| One container per layer, mapped by layer id | Reorder is a child swap; opacity/visibility are container props. |
| One container per chunk, one sub-container per terrain, sprites from that terrain's atlas | Pixi batches a whole chunk in few draw calls; a repaint touches only the 4 display tiles around the cell. See [dual-grid.md](dual-grid.md). |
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
- One tile = 32 world px, matching the 32×32 source sprites. Textures use nearest-neighbor scaling and sprites snap to whole pixels, so pixel art stays crisp at any zoom.
- Screen↔world conversion lives in one helper used by all tools.

## Open questions

- Grid: square only for prototype; hex later?
