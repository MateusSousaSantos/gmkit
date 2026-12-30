# Play Mode & Tokens

Tokens are already prepared per map, with their own type ([tokens.md](tokens.md)); the `Token` below predates it.

```rust
struct Token { id, name, asset, pos: Vec2, size: u8 /* tiles */, kind: Pc | Npc, owner: Option<PlayerId>, vision: Option<f32>, hidden: bool }
```

| Decision | Why |
|---|---|
| Tokens live in `Map`, not in a layer | Always above map layers; never painted over by mistake. |
| `owner` decides who may move a token | Players move their PCs; GM moves everything. |
| `hidden` tokens never sent to players | Ambushes; enforced by Rust, not by the client. |
| Positions snap to grid center by default, free with Alt | Matches table play; free placement still possible. |

## Mode switch

```mermaid
stateDiagram-v2
  [*] --> Prepare
  Prepare --> Play: Start session
  Play --> Prepare: End session
  state Play {
    [*] --> Running
    Running --> Paused: GM pauses (players frozen)
    Paused --> Running
  }
```

Play will be one more [map mode](modes.md) beside Edit and [Prepare](prepare.md). Editor tools stay available to the GM during play (live edits are just commands).

## Moving a token

```mermaid
sequenceDiagram
  participant C as Client (GM or player)
  participant R as Rust core
  participant V as All views
  C->>C: Drag token (local preview)
  C->>R: MoveToken{id, from, to}
  R->>R: Check owner, check path not through wall
  alt allowed
    R->>R: Apply, recompute fog for owner
    R-->>V: MoveToken (+ fog delta to players)
  else rejected
    R-->>C: reject → snap back
  end
```

| Decision | Why |
|---|---|
| Only the drop is sent, not every drag frame | Less traffic; others see the final move. *(Live drag ghost is an open question.)* |
| Wall check: straight segment from → to against `blocks_move` edges ([walls.md](walls.md)) | Stops players walking through walls; full pathfinding not needed for prototype. |

## Open questions

- Initiative tracker, HP, conditions: in prototype or later?
- Show other players' drag in real time?
