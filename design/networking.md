# Second Screen & Networking

Both modes use the same player view (React + Pixi) and the same command stream. Only the transport differs.

```mermaid
flowchart LR
  Core[Rust core] --> F{Per-view filter}
  F -- Tauri events --> W2[Second Tauri window]
  F -- WebSocket --> B1[Browser player 1]
  F -- WebSocket --> B2[Browser player n]
```

| Decision | Why |
|---|---|
| One player-view bundle for both modes | One codebase; second screen is just a local client. |
| Filter per view in Rust (gm_only layers, hidden tokens, fog) | Clients only get what they may see; nothing to cheat with in dev tools. |
| Messages = `Command` + `Snapshot` + small session messages, serde JSON | Reuses commands; JSON is easy to debug and fine for this data size. |

## Second screen

- Opened as a second `WebviewWindow` loading the player route, typically fullscreen on the TV/monitor.
- Acts as a single "table" player: sees union of all PC visions.

## Local server

- `axum` inside the Tauri process: serves the player-view static files and a `/ws` endpoint.
- Binds `0.0.0.0:<port>` only while a session is hosted.

```mermaid
sequenceDiagram
  participant B as Browser
  participant S as axum server
  participant R as Rust core
  B->>S: GET / (player view)
  B->>S: WS /ws?code=ABCD
  S->>R: join(code, name)
  R-->>B: Welcome{player_id} + filtered Snapshot
  loop session
    R-->>B: filtered Commands
    B->>R: MoveToken / ping
  end
  B--xS: disconnect → token kept, marked offline
```

| Decision | Why |
|---|---|
| Join code in the URL, GM assigns tokens to players | No accounts; GM stays in control. |
| Full snapshot on join/reconnect, then deltas | Simple and robust; no replay log needed. |
| Assets served over HTTP (`/assets/:id`), not over WS | Browser caching; keeps WS small. |

## Open questions

- Reaching players outside the LAN: manual port forwarding, UPnP, or a relay/tunnel (share link)?
- HTTPS for remote play (browsers restrict some APIs on plain HTTP)?
