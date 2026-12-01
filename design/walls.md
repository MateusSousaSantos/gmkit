# Walls

Everything is top-down, so a wall is a shape on the ground plane: no wall faces, no y-sorting. There are two kinds, and both turn into the same thing: **blocking edges** that lighting, fog, and movement read.

| Kind | Example | Stored as |
|---|---|---|
| Thick wall | Stone wall, cliff, pillar mass | A terrain with blocking flags, painted like any terrain |
| Thin wall | Wooden partition, door, window | An edge segment between grid vertices |

## Thick walls: blocking terrains

```rust
struct Terrain { id, name, atlas: Option<LibraryId>, color: u32, blocks_light: bool, blocks_move: bool, tag }
```

| Decision | Why |
|---|---|
| Flags on `Terrain`, no separate wall type | Painting, undo, the dual-grid look, and the 16-tile atlas all come for free. |
| Outline = cell edges between a blocking cell and a non-blocking cell | A painted cell covers exactly its square (see [dual-grid.md](dual-grid.md)), so the outline matches what is drawn. |
| A cell blocks if any layer has a blocking terrain there | Walls can live on whatever layer suits the art. |

## Thin walls: edge segments

```rust
struct WallSegment { id, a: (i32, i32), b: (i32, i32), kind: Wall | Door { open: bool } | Window }
struct Layer { ..., walls: Vec<WallSegment> }
```

| Decision | Why |
|---|---|
| Endpoints are grid vertices; the wall tool snaps to them | Lines up with terrain outlines, so edge merging stays exact. |
| Blocking comes from `kind`: Wall blocks both, Window blocks move only, a Door blocks both until it is open | No flags that can contradict the kind. |
| Stored per layer | A secret door lives on a `gm_only` layer like other GM secrets. |
| Walls on a `gm_only` layer still block players | Players can't see a secret wall, but they can't walk or see through it either. |
| Add/remove/edit are commands; opening a door in play goes on the play history | Same split as token moves (see [commands.md](commands.md)). |

## Blocking edges

```mermaid
flowchart LR
  T[Blocking terrain cells] --> O[Outline edges]
  S[Wall segments] --> O
  O --> M[Merge collinear, per chunk, cached]
  M --> L[Light visibility JS]
  M --> F[Fog visibility Rust]
  M --> V[Move check Rust]
```

| Decision | Why |
|---|---|
| Rust computes edges; views receive them as `map:occluders` per changed chunk | One implementation. Fog and move checks must run in Rust anyway. |
| Recompute only chunks touched by a command | Painting stays cheap on large maps. |
| Each edge keeps `blocks_light` and `blocks_move` | A window lets light through but not tokens. |

## Phasing

| Milestone | Scope |
|---|---|
| Dual grid (next) | `blocks_light` / `blocks_move` on `Terrain`, one placeholder wall terrain, outline extraction in Rust with a debug overlay |
| Lighting | Edge merging + `map:occluders`, light visibility |
| Walls & doors | `WallSegment`, wall tool, door toggle in play |

## Open questions

- Door rules (locks, who may open) are deferred to the game-side design.
