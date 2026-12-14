# Map Settings

Map-wide options that belong to no layer: name, seed, noise tint strength from [tile-variety.md](tile-variety.md), and ambient light from [lighting.md](lighting.md), set by hand or by a time of day. Edited in one panel, stored as one struct.

```rust
struct MapSettings {
  name: String,
  seed: u32,                                    // cosmetic randomness (noise tint, variant picks)
  variation: f32,  // noise tint strength, 0–1
  ambient: u32,    // ambient light color
  ambient_level: f32, // 0–1; white at 1 = daylight, no light pass
  time: f32,       // hour of day, 0–24; where the time arc's sun sits
}
```

| Decision | Why |
|---|---|
| One `MapSettings` struct on `Map`, changed only by `EditMap { old, new }` | Same shape as `EditLayer`/`EditTerrain`: undo, save and sync for free. One command for every field, so new settings need no new command. |
| Noise strength is one value for the map, not per layer | A map reads as one place; per-layer strength was a knob nobody needed. Applied to every terrain layer's filter. |
| Seed is shown with a Reroll button | Lets the GM shuffle the variant/noise pattern if it lands badly. |
| Name trimmed, must not be empty; variation clamped (Rust) | Rust stays the authority; the UI only previews. |
| Sliders preview live in the mirror, commit one `EditMap` on release | Same pattern as opacity. |
| Time of day sets `ambient` + `ambient_level` from a sky curve; both stay editable after | Friendlier than presets (one drag), while the GM can still tint a scene by hand. The renderer only reads ambient, so time changes nothing downstream. |
| `time` is stored even though it doesn't drive rendering | The sun stays where the GM left it on reopen. Editing color or level by hand doesn't move it. |

## UI

Settings live in the sidebar's Config tab ([editor-tools.md](editor-tools.md#sidebar-tabs)); the top bar shows the map name.

| Decision | Why |
|---|---|
| A sidebar tab instead of a centered modal | The whole map stays visible, so time of day, ambient and noise changes are seen as they're made. |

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
  Ambient  ■  ▬▬○──────  25%
```

### Time of day

A half circle: Midnight (0:00) at the left end, Dawn (6:00), Noon (12:00) on top, Dusk (18:00), Midnight (24:00) at the right end. The arc is painted with the sky curve; the thumb is a sun by day and a moon by night; the time shows under the arc in 15 min steps.

| Hour | Color | Level |
|---|---|---|
| 0 Midnight | `#5a6aa8` | 25 % |
| 5 | `#6878b8` | 30 % |
| 6 Dawn | `#ffa070` | 55 % |
| 8 | `#fff0d8` | 90 % |
| 10–14 | `#ffffff` | 100 % (light pass off) |
| 16 | `#fff0d8` | 90 % |
| 18 Dusk | `#ffb88a` | 60 % |
| 19.5 | `#8a78b0` | 40 % |
| 24 Midnight | `#5a6aa8` | 25 % |

Linear between keys. Dragging snaps to a marker within 30 min; clicking a marker label jumps to it; arrow keys step 15 min (Shift: 1 h).

| Decision | Why |
|---|---|
| Whole day on one half circle, midnight at both ends | Reads like the sun's path; noon on top is where people expect it. A full circle would need more room in a 380 px dialog. |
| Replaces the Day / Dusk / Night / Pitch black buttons | Same job, one control. Pitch black is the level slider at 0. |
| 10–14 is exact daylight | A whole stretch of midday skips the light pass, not one point. |

Variant chances stay per terrain, in the Tileset's Variants modal ([tile-variety.md](tile-variety.md), section C).

```mermaid
flowchart LR
  Open[Config tab] --> Dlg[Panel reads mirror.settings]
  Dlg -- time arc moves --> Curve[sky curve: time to ambient + level] --> Prev
  Dlg -- slider moves --> Prev[mirror.previewSettings] --> View[MapView re-applies]
  Dlg -- release / blur / Reroll --> Cmd[EditMap] --> Rust[Rust: validate, apply, undo, sync]
  Rust -- map:command --> M[Mirror commits] --> View
```

MapView only re-tints when `variation` changes; a seed change rebuilds the visible chunks.
