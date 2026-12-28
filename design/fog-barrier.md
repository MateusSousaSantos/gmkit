# Fog Barrier

Built 2026-12-27. An optional limit on the endless map: the GM paints the playable cells, and everything outside is deep fog in a color of their choice.

## Model

```rust
struct Map { ..., play_area: HashMap<ChunkCoord, PlayChunk> }   // empty = no limit, no fog
type PlayChunk = [u32; 32];                                     // a bit per cell, a number per row
struct MapSettings { ..., barrier_color: u32 }                  // default #3c4454
Command::PaintPlayArea { cells: Vec<PlayCell> }                 // (pos, old, new)
```

| Decision | Why |
|---|---|
| Paint what is playable, not what is fogged | The playable part is finite; the outside is not. |
| No cells = no limit | The barrier is optional without a separate on/off flag to keep in step. |
| One per map, on no layer | It bounds the map, not one floor of its art. |
| Separate from areas | A cell holds one area; buildings must fit inside the limit. |
| Color in `MapSettings`, changed by `EditMap` | Undo, save and sync for free. |

## Look

```mermaid
flowchart LR
  C[Playable cells] --> D[Distance to the nearest one, per cell] --> N[+ drifting noise] --> B[Dithered bands] --> F[Fog in the barrier color]
```

| Decision | Why |
|---|---|
| Playable cells stay fully clear; fog thickens outside and is solid within 3 tiles | No playable cell is hidden, and nothing shows through past the edge. |
| Same noise and dithering as weather fog, drifting with the wind | It belongs to the same world. Shift+F stops the drift; the fog stays, since it is a limit and not an effect. |
| Not multiplied by light | The fog keeps its color day and night. |
| Faint lighter and darker wisps in the solid part | A flat fill would read as a missing map. |
| Over the map, roofs and weather, under the grid and editor marks | Nothing outside shows, lamps and rain included. |
| Not in the home gallery picture | It shows the whole map, unlit and without overlays ([home.md](home.md)). |

Code: `canvas/barrier.ts` (`BarrierPass`). Distances go in a texture with one texel per visible cell, rebuilt only when the playable area or the view's 16-cell blocks change.

## Editor

A **Playable area** section in the Areas tab: Paint playable area (M), Fog color, Remove limit.

| Decision | Why |
|---|---|
| Paint, Erase and Rectangle work as for tiles; no Bucket | An endless map has nothing to stop a fill. |
| While painting it, the fog is see-through and the playable area has a 2 px outline, the same at every zoom | The GM sees what they are including and exactly where it ends. |
| A view button (Shift+M) hides the fog | The GM can still build outside the limit. |
| Remove limit clears every cell in one undo step | The way back to an endless map. |

## Later (play mode)

Tokens can't leave the playable area, and what lies outside is never sent to players.
