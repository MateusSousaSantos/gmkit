# Map Settings

Map-wide options that belong to no layer: name, seed, noise tint strength from [tile-variety.md](tile-variety.md), and the sun and sky light from [lighting.md](lighting.md#sun), set by a time of day and tuned by hand. Edited in one panel, stored as one struct.

```rust
struct MapSettings {
  name: String,
  seed: u32,                                    // cosmetic randomness (noise tint, variant picks)
  variation: f32,  // noise tint strength, 0–1
  time: f32,       // hour of day, 0–24: where the sun (6–18) or moon is, so its direction and shadow length
  north: f32,      // degrees, 0–360, clockwise: turns the source's path on the map
  custom_sky: bool, // sun/sky colors and levels were set by hand: the time no longer changes them
  sun: u32,        // sun or moon color
  sun_level: f32,  // 0–1
  ambient: u32,    // sky color: what shadows and unlit places get
  ambient_level: f32, // 0–1; white at 1 = no light pass
  weather: Weather, // rain, snow, fog, wind: weather.md
  barrier_color: u32, // fog outside the playable area, set in the Areas tab: fog-barrier.md
}
```

| Decision                                                                                                                                        | Why                                                                                                                                      |
| ----------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| One `MapSettings` struct on `Map`, changed only by `EditMap { old, new }`                                                                       | Same shape as `EditLayer`/`EditTerrain`: undo, save and sync for free. One command for every field, so new settings need no new command. |
| Noise strength is one value for the map, not per layer                                                                                          | A map reads as one place; per-layer strength was a knob nobody needed. Applied to every terrain layer's filter.                          |
| Seed is shown with a Reroll button                                                                                                              | Lets the GM shuffle the variant/noise pattern if it lands badly.                                                                         |
| Name trimmed, must not be empty; variation clamped (Rust)                                                                                       | Rust stays the authority; the UI only previews.                                                                                          |
| Sliders preview live in the mirror, commit one `EditMap` on release                                                                             | Same pattern as opacity.                                                                                                                 |
| Time of day sets sun and sky color + level from a sky curve, until the GM edits one by hand (`custom_sky`); Reset goes back (Mateus 2026-12-18) | One drag gives a believable scene, and a hand-tuned tint is never silently overwritten by moving the time.                               |
| `time` also places the source, so it drives shadow direction and length (Mateus 2026-12-17)                                                     | One drag gives a believable day: shadows swing and stretch toward dawn and dusk.                                                         |
| `north` turns the whole path; the GM sets it by aiming the shadow, not a compass (Mateus 2026-12-18)                                            | Where shadows fall is what a GM cares about on a battle map; "north" had to be combined with the time in your head.                      |

## UI

Settings live in the sidebar's Config tab ([editor-tools.md](editor-tools.md#sidebar-tabs)); the top bar shows the map name.

| Decision                                  | Why                                                                                            |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------- |
| A sidebar tab instead of a centered modal | The whole map stays visible, so time of day, light and noise changes are seen as they're made. |

Prepare and Play also have **Looks**: the time, colors and weather of a moment, saved under a name. Play hides what makes the map rather than the moment: name, seed, noise and shadow direction ([play.md](play.md)).

```
Config tab
General
  Name   [Goblin Caves         ]
  Seed   1834201          [Reroll]
Tile variety
  Noise  ▬▬▬▬▬▬○───  70%
Time of day
  15:00  Afternoon
  [night▒▒dawn░░░░noon░░░(☀)░dusk▒▒night]
  0      Dawn     Noon     Dusk      24
Shadows
   ╭───╮   Drag the dot to aim shadows.
   │ ■◣●│   Now: up-right, 1.1 tiles
   ╰───╯   Length follows the time.
▸ Sun & sky colors              [Follows time]
    Sun  ■  ▬▬▬▬○───  55%       (open)
    Sky  ■  ▬▬▬○────  45%
```

### Time of day

A flat 24 h bar, midnight at both ends, painted with the sky curve (what lit ground looks like at each hour). Labels under it: 0, Dawn (6:00), Noon (12:00), Dusk (18:00), 24. The thumb is a sun by day, a moon by night. Above the bar: the time (15 min steps) and the name of that part of the day (Night, Dawn, Morning, Noon, Afternoon, Dusk).

Dragging anywhere on the bar sets the time, snapping to a marker within 30 min; clicking a label jumps to it; arrow keys step 15 min (Shift: 1 h).

Day (6–18) the source is the sun, night the moon, on the same path 12 h later. At fraction `f` of its 12 h it rises at the map's right, passes below it at its highest, and sets at its left (direction `(cos πf, sin πf)`, y down), so with `north` 0 noon shadows point up. `north` turns that direction clockwise. Elevation is `60° · sin(πf)`.

| Hour        | Sun / moon | Level | Sky       | Level |
| ----------- | ---------- | ----- | --------- | ----- |
| 0 Midnight  | `#a8b8ff`  | 20 %  | `#3a4878` | 20 %  |
| 5           | `#a8b8ff`  | 5 %   | `#4a5890` | 22 %  |
| 6 Dawn      | `#ff9a60`  | 0 %   | `#6a70a8` | 35 %  |
| 8           | `#ffe2b8`  | 50 %  | `#a8b4d8` | 40 %  |
| 12 Noon     | `#ffffff`  | 55 %  | `#c8d4f0` | 45 %  |
| 16          | `#ffe2b8`  | 50 %  | `#a8b4d8` | 40 %  |
| 18 Dusk     | `#ff9a60`  | 0 %   | `#7a6aa0` | 35 %  |
| 19          | `#a8b8ff`  | 5 %   | `#4a5890` | 22 %  |
| 24 Midnight | `#a8b8ff`  | 20 %  | `#3a4878` | 20 %  |

Linear between keys.

### Shadows

A small top-down dial: a pillar in the middle and the shadow it casts now, with a handle at the shadow's tip. A faint dotted trail shows where the tip goes over the whole day (or night). Dragging the handle (or anywhere on the dial) aims the shadow at that angle, snapped to 15° (Shift: free); arrow keys turn it 15° (Shift: 1°). Beside it: the direction in words (up, up-right, …) and the length in tiles.

Aiming sets `north` so that the shadow at the current time points there: `north = aim − 180° − 180°·f`. Moving the time keeps `north`, so shadows keep swinging east to west from the aimed angle.

### Sun & sky colors

Collapsed by default. The header shows **Follows time** while `custom_sky` is off, **Custom** plus a Reset button once a color or level was edited by hand. Inside: color + level rows for Sun (Moon at night) and Sky.

| Decision                                                             | Why                                                                                                           |
| -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Straight 24 h bar instead of the half-circle arc (Mateus 2026-12-18) | A wide, easy target that reads like a timeline; the arc was thin and drawn side-on while the map is top-down. |
| Aim the shadow instead of a North dial (Mateus 2026-12-18)           | Sets the thing the GM sees on the map, directly; the trail shows how it will move with the time.              |
| Colors folded away, with Follows time / Custom (Mateus 2026-12-18)   | Most GMs only need the time; hand tuning stays one click away and is no longer overwritten without notice.    |
| Replaces the Day / Dusk / Night / Pitch black buttons                | Same job, one control. Pitch black is both levels at 0.                                                       |
| Sun + sky ≈ 100 % at noon                                            | Lit ground shows the art as drawn; shadows keep 45 %.                                                         |
| Sources fade to 0 % at 6:00 and 18:00                                | Shadows flip sides when sun and moon swap; at 0 % there is none to see. A custom level keeps its flip.        |

Variant chances stay per terrain, in the Tileset's Variants modal ([tile-variety.md](tile-variety.md), section C).

```mermaid
flowchart LR
  Open[Config tab] --> Dlg[Panel reads mirror.settings]
  Dlg -- time bar moves --> Curve[sky curve unless custom_sky] --> Prev
  Dlg -- shadow dial or slider moves --> Prev[mirror.previewSettings] --> View[MapView re-applies]
  Dlg -- release / blur / Reroll --> Cmd[EditMap] --> Rust[Rust: validate, apply, undo, sync]
  Rust -- map:command --> M[Mirror commits] --> View
```

MapView only re-tints when `variation` changes; a seed change rebuilds the visible chunks.
