# Map Settings

Map-wide options that belong to no layer: name, seed, noise tint strength from [tile-variety.md](tile-variety.md), and the sun and sky light from [lighting.md](lighting.md#sun), set by a time of day and tuned by hand. Edited in one panel, stored as one struct.

```rust
struct MapSettings {
  name: String,
  seed: u32,                                    // cosmetic randomness (noise tint, variant picks)
  variation: f32,  // noise tint strength, 0–1
  time: f32,       // hour of day, 0–24: where the sun (6–18) or moon is, so its direction and shadow length
  north: f32,      // degrees, 0–360, clockwise: turns the source's path on the map
  sun: u32,        // sun or moon color
  sun_level: f32,  // 0–1
  ambient: u32,    // sky color: what shadows and unlit places get
  ambient_level: f32, // 0–1; white at 1 = no light pass
}
```

| Decision | Why |
|---|---|
| One `MapSettings` struct on `Map`, changed only by `EditMap { old, new }` | Same shape as `EditLayer`/`EditTerrain`: undo, save and sync for free. One command for every field, so new settings need no new command. |
| Noise strength is one value for the map, not per layer | A map reads as one place; per-layer strength was a knob nobody needed. Applied to every terrain layer's filter. |
| Seed is shown with a Reroll button | Lets the GM shuffle the variant/noise pattern if it lands badly. |
| Name trimmed, must not be empty; variation clamped (Rust) | Rust stays the authority; the UI only previews. |
| Sliders preview live in the mirror, commit one `EditMap` on release | Same pattern as opacity. |
| Time of day sets sun and sky color + level from a sky curve; all four stay editable after | Friendlier than presets (one drag), while the GM can still tint a scene by hand. Editing them by hand doesn't move the sun. |
| `time` also places the source, so it drives shadow direction and length (Mateus 2026-12-17) | One drag gives a believable day: shadows swing and stretch toward dawn and dusk. |
| `north` turns the whole path, set with a small compass dial (Mateus 2026-12-17) | Lets a GM aim noon shadows where they look best on that map, without leaving the time arc. |

## UI

Settings live in the sidebar's Config tab ([editor-tools.md](editor-tools.md#sidebar-tabs)); the top bar shows the map name.

| Decision | Why |
|---|---|
| A sidebar tab instead of a centered modal | The whole map stays visible, so time of day, light and noise changes are seen as they're made. |

```
Config tab
General
  Name   [Goblin Caves         ]
  Seed   1834201          [Reroll]
Tile variety
  Noise  ▬▬▬▬▬▬○───  70%
Lighting
              Noon ☀
        Dawn ╭───●───╮ Dusk
   Midnight ─╯  14:30 ╰─ Midnight
  North  (↑)  0°        Sun  ■  ▬▬▬▬○───  55%
                       Sky  ■  ▬▬▬○────  45%
```

### Time of day

A half circle: Midnight (0:00) at the left end, Dawn (6:00), Noon (12:00) on top, Dusk (18:00), Midnight (24:00) at the right end. The arc is painted with the sky curve; the thumb is a sun by day and a moon by night; the time shows under the arc in 15 min steps.

Day (6–18) the source is the sun, night the moon, on the same path 12 h later. At fraction `f` of its 12 h it rises at the map's right, passes below it at its highest, and sets at its left (direction `(cos πf, sin πf)`, y down), so with `north` 0 noon shadows point up. `north` turns that direction clockwise. Elevation is `60° · sin(πf)`.

| Hour | Sun / moon | Level | Sky | Level |
|---|---|---|---|---|
| 0 Midnight | `#a8b8ff` | 20 % | `#3a4878` | 20 % |
| 5 | `#a8b8ff` | 5 % | `#4a5890` | 22 % |
| 6 Dawn | `#ff9a60` | 25 % | `#6a70a8` | 35 % |
| 8 | `#ffe2b8` | 50 % | `#a8b4d8` | 40 % |
| 12 Noon | `#ffffff` | 55 % | `#c8d4f0` | 45 % |
| 16 | `#ffe2b8` | 50 % | `#a8b4d8` | 40 % |
| 18 Dusk | `#ff9a60` | 25 % | `#7a6aa0` | 35 % |
| 19 | `#a8b8ff` | 5 % | `#4a5890` | 22 % |
| 24 Midnight | `#a8b8ff` | 20 % | `#3a4878` | 20 % |

Linear between keys. Dragging snaps to a marker within 30 min; clicking a marker label jumps to it; arrow keys step 15 min (Shift: 1 h). The North dial snaps to 15° when dragged or stepped with the arrow keys (Shift: free / 1°).

| Decision | Why |
|---|---|
| Whole day on one half circle, midnight at both ends | Reads like the sun's path; noon on top is where people expect it. A full circle would need more room in the 380 px sidebar. |
| Replaces the Day / Dusk / Night / Pitch black buttons | Same job, one control. Pitch black is both levels at 0. |
| Sun + sky ≈ 100 % at noon | Lit ground shows the art as drawn; shadows keep 45 %. |
| Sources fade out near the horizon | The longest shadows are the faintest, and the sun-to-moon swap has no jump. |

Variant chances stay per terrain, in the Tileset's Variants modal ([tile-variety.md](tile-variety.md), section C).

```mermaid
flowchart LR
  Open[Config tab] --> Dlg[Panel reads mirror.settings]
  Dlg -- time arc moves --> Curve[sky curve: time to sun + sky] --> Prev
  Dlg -- dial or slider moves --> Prev[mirror.previewSettings] --> View[MapView re-applies]
  Dlg -- release / blur / Reroll --> Cmd[EditMap] --> Rust[Rust: validate, apply, undo, sync]
  Rust -- map:command --> M[Mirror commits] --> View
```

MapView only re-tints when `variation` changes; a seed change rebuilds the visible chunks.
