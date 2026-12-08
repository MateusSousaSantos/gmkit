# Map Settings

Map-wide options that belong to no layer: name, seed, noise tint strength from [tile-variety.md](tile-variety.md), and ambient light from [lighting.md](lighting.md). Edited in one dialog, stored as one struct.

```rust
struct MapSettings {
  name: String,
  seed: u32,                                    // cosmetic randomness (noise tint, variant picks)
  variation: f32,  // noise tint strength, 0–1
  ambient: u32,    // ambient light color
  ambient_level: f32, // 0–1; white at 1 = daylight, no light pass
}
```

| Decision | Why |
|---|---|
| One `MapSettings` struct on `Map`, changed only by `EditMap { old, new }` | Same shape as `EditLayer`/`EditTerrain`: undo, save and sync for free. One command for every field, so new settings need no new command. |
| Noise strength is one value for the map, not per layer | A map reads as one place; per-layer strength was a knob nobody needed. Applied to every terrain layer's filter. |
| Seed is shown with a Reroll button | Lets the GM shuffle the variant/noise pattern if it lands badly. |
| Name trimmed, must not be empty; variation clamped (Rust) | Rust stays the authority; the UI only previews. |
| Sliders preview live in the mirror, commit one `EditMap` on release | Same pattern as opacity. |

## UI

Topbar shows the map name and a settings button that opens a modal dialog (Esc or backdrop closes).

```
Map settings                          [x]
General
  Name   [Goblin Caves         ]
  Seed   1834201          [Reroll]
Tile variety
  Noise  ▬▬▬▬▬▬○───  70%
Lighting
  Preset   [Day] [Dusk] [Night] [Pitch black]
  Ambient  ■  ▬▬○──────  25%
```

Variant chances stay per terrain under the Tileset panel ([tile-variety.md](tile-variety.md), section C).

```mermaid
flowchart LR
  Open[Settings button] --> Dlg[Dialog reads mirror.settings]
  Dlg -- slider moves --> Prev[mirror.previewSettings] --> View[MapView re-applies]
  Dlg -- release / blur / Reroll --> Cmd[EditMap] --> Rust[Rust: validate, apply, undo, sync]
  Rust -- map:command --> M[Mirror commits] --> View
```

MapView only re-tints when `variation` changes; a seed change rebuilds the visible chunks.
