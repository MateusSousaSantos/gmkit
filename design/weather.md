# Weather

Built 2026-12-21. Map-wide rain, snow and fog, plus the wind that moves them and drifting particles ([particles.md](particles.md)).

## Model

Weather lives in `MapSettings` ([map-settings.md](map-settings.md)), edited by `EditMap`.

```rust
enum Precip { None, Rain, Snow }
struct Weather {
  precip: Precip,
  amount: f32,      // 0–1: drizzle → downpour, flurries → blizzard
  storm: bool,      // rain only: lightning flashes
  fog: f32,         // 0–1: none → thick
  wind_dir: f32,    // degrees, clockwise from up the map
  wind: f32,        // 0–1: calm → gale
}
// MapSettings { ..., weather: Weather }; default clear, wind 20 % blowing right
```

| Decision | Why |
|---|---|
| In `MapSettings`, no new command | Map-wide like the time of day; undo, save and sync for free. |
| Rain or snow, plus fog on its own axis | Foggy drizzle and a misty snowfall are common; two sliders cover every mix. |
| Wind is shared by rain, snow, fog, grass and particles marked `wind` | One drag makes the whole map lean the same way: slanted rain, drifting smoke, leaves blown along. |
| No automatic dimming of the sun (Mateus 2026-12-21) | The GM already sets light by the time of day and Sun & sky colors; weather changing it behind their back would fight a hand-tuned look. |
| No snow cover or puddles on the ground | Ground is the GM's tiles; painting a snow terrain is clearer than a fake overlay. |

## Look

| Weather | How it draws |
|---|---|
| Rain | Short pixel streaks falling at the wind's slant, each ending in a small splash ring. More `amount` = more, longer and faster streaks. |
| Snow | Flakes of 1–2 art pixels drifting down, swaying; more `amount` = more, faster, slanted by wind. |
| Storm | Every 8–20 s (random), two quick flashes: the sky light jumps toward white. |
| Fog | Soft drifting noise in a few pixel-art bands, moving with the wind; `fog` sets how much of the map it hides. |

| Decision | Why |
|---|---|
| Rain and snow are world-anchored particles, only in the view | Panning moves past them like the ground; the count follows the visible area, so it costs the same at any map size. |
| At most 2,500 drops or flakes | Zoomed far out they thin instead of costing more. (A scrolling texture for low zoom was planned; not needed so far.) |
| Fog, rain and snow are drawn into one screen texture, then shown with their color times the light on weather ([below](#light-on-weather)) | Rain is invisible in the dark and glints under a lamp; fog glows around torches and is black at midnight. Without the lighting preview, weather shows unlit. |
| Fog is a shader quad, not particles: drifting noise in 4 Bayer-dithered levels on art pixels | One quad hides the whole view evenly and matches the banded light, smooth when zoomed out like it ([lighting.md](lighting.md#look)); local fog banks are the Mist preset. |
| Storm flash brightens the sky in the light pass, not the art | Shadows and lights stay readable during a flash; the scene goes bright, not washed out. Only visible with lighting on (always in the player view). |

## Light on weather

Weather hangs above the ground, so it has its own light texture instead of the ground's (Mateus 2026-12-28: tree shadows cut holes in the fog, and props under a roof showed in the fog above it).

| Where | Light on weather |
|---|---|
| Outdoors | Sky + sun, no sun shadows; plus placed lights, stopped by walls only. |
| Over a shown roof | Sky + sun, like the roof itself; no lamps from below. |
| Inside an area | The area's base light (plus the sun if uncovered) and placed lights. |

| Decision | Why |
|---|---|
| No shadows from the sun, trees or props, and no normal-map shading | Fog lies over them and veils them; copying them made it look painted on the ground. |
| Walls still stop placed lights | A lamp in a room must not glow in the fog behind the wall. |
| Each light is drawn a second time, only while there is weather | Clear maps cost nothing extra. |

## Indoors

```mermaid
flowchart LR
  W[Weather: rain / snow / fog] --> Q{Cell under a covered area?}
  Q -- no --> Draw[Drawn]
  Q -- yes --> WI{Weather inside?}
  WI -- yes --> Draw
  WI -- no --> R{Its roof shown?}
  R -- yes --> Roof[Drawn over the roof]
  R -- no, hidden or open --> Mask[Not drawn: dry and clear inside]
```

| Decision | Why |
|---|---|
| Covered areas ([areas.md](areas.md)) keep weather out where their roof is hidden (roofs off, no roof, or open): those cells are erased from the weather texture | A revealed room is dry and clear inside; reuses the same cells as the roof and the sun. |
| Over a shown roof, weather draws on top | Rain falling on a roof is what you'd see from above. |
| Uncovered areas don't mask it | A courtyard gets rained on. |
| A covered area can let weather in: **Weather inside** in its modal, under Covered (Mateus 2026-12-21); rooms follow their building | A ruin or a broken roof keeps its indoor light and sun shadow but still gets rain and fog. |

## Draw order

```mermaid
flowchart TD
  L[Map layers + lit particles] --> X[Light pass multiply]
  X --> G[Glow particles]
  G --> R[Roofs]
  subgraph W[Weather texture]
    F[Fog] --> P[Rain / snow] --> E[Erase covered cells without a shown roof]
  end
  R --> C[Weather texture x light on weather]
  W --> C
  C --> Giz[Editor gizmos]
```

Code: `canvas/weather.ts` (`WeatherPass`), wind in `canvas/particles.ts` (`windVelocity`).

## Editor

A **Weather** section at the end of the Config tab:

```
Weather
  Sky  [Clear] [Rain] [Snow]   [ ] Storm (rain only)
  Amount  ▬▬▬▬○─────  40%      (not when clear)
  Fog     ▬▬○───────  20%
  Wind    ▬▬○───────  30%
  (dial: drag the arrow)  Blows right
```

| Decision | Why |
|---|---|
| In Config, not its own tab | It is a map setting; the map stays visible while tuning it. |
| Wind aimed on a dial (15° steps, Shift free, arrow keys) | The arrow points where things blow. |
| Sliders preview live and commit one `EditMap` on release | Same as every map setting. |
| The Effects view button (Shift+F) also hides weather | One switch for everything that moves. |

## Open questions

- Players turning off storm flashes and heavy weather in their own view: left for play mode (Mateus 2026-12-21).
