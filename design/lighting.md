# Lighting

The map is lit by one sun (or moon) whose light walls shadow, plus lights placed on layers. Everything renders as a banded light texture multiplied over the layers. This doc covers the editor; play mode (token vision, fog of war) is decided later.

## Model

A light is the light part of a map object ([hierarchy.md](hierarchy.md)): a bare light is an object with only that part, a torch is a prop with one.

```rust
enum LightAnim { None, Flicker, Pulse }
struct ObjLight {
  offset: (f32, f32),    // tiles from the object's center, before its turn and scale
  bright: f32, dim: f32, // radii in tiles, 0 ≤ bright ≤ dim
  color: u32,            // 0xRRGGBB
  intensity: f32,        // 0–1, shown as 0–100 %; scales the whole light
  anim: LightAnim,
  shadows: bool,         // false = a glow that ignores walls
  on: bool,              // switched off without deleting (a torch put out)
}
// MapObject { ..., hidden, light: Option<ObjLight> }: `hidden` (GM only) is the object's
```

| Decision | Why |
|---|---|
| Lights belong to a layer and are listed under it in the layers panel | One hierarchy for everything placed; hiding or removing a layer hides or removes its lights. Light up every layer regardless. |
| Bright + dim radius in tiles | How GMs already think (torch 4/8); play mode can read "in dim light" from it. |
| Intensity 0–100 % (default 100 %), multiplies the light's color and bands | A candle and a bonfire differ in strength, not just reach; a percent is clearer than raw numbers. Capped at 100 % so lights never wash out the art. |
| Edited with the object's `EditObject` ([hierarchy.md](hierarchy.md#commands)) | One command for props and lights. |
| Sun and sky light in `MapSettings` ([map-settings.md](map-settings.md)), edited by `EditMap`, set from a time of day and tuned by hand | Map-wide, so they live with the other map settings; no new command. |

## Look

Banded falloff: full light inside `bright`, then 7 steps down to dark at `dim` (70 %, 60 % … 10 %). Distances are measured to the art pixel, so bands are pixel-aligned like the art. Each band is ordered-dithered (8×8 Bayer) into the next across its whole width, so the falloff reads as a pixel-art gradient.

| Decision | Why |
|---|---|
| 8 bands (full + 7 steps of 10 %), fixed in the shader | Keeps the step at `bright` so bright vs dim stays readable; blending across the whole band hides the rings that dithering only the band edges showed (Mateus 2026-12-17, over 5 % steps or one fade from 100 %). A setting later is one uniform. |
| Bayer dither across each whole band, anchored to world pixels | Hides the steps in a pixel-art way; the pattern stays put when panning or flickering. |
| Below one screen pixel per art pixel, the dither's exact average (a smooth falloff) instead; the noise tint and weather fog do the same (Mateus 2026-12-28) | Zoomed out, the screen skips parts of the pattern and it shows as large false squares, or as rings at 50 %. Same brightness and size; only turning the dither off would leave rings. |
| Lights add, then the sum multiplies the scene | Overlapping lights brighten; cost scales with lights, not tiles. |
| Rain, snow and fog get their own light texture ([weather.md](weather.md#light-on-weather)) | They hang above the ground, so its shadows and props must not show in them. |
| Flicker and Pulse change intensity from a time value | No CPU work beyond one uniform per light. |
| Props with a normal map are shaded by light direction ([normal-maps.md](normal-maps.md)) | Relief on props without touching the flat look of everything else. |

### Shadows

**Rule: every shadow behaves the same**, whatever casts it (placed light or sun, and any source added later): each wall segment casts **one** shadow with a hard core and a smooth penumbra. The penumbra starts at zero at each end of the wall and widens with distance behind that end, as from a small round source. A side that another wall continues or runs along stays hard, so joined walls cast one shadow with no seam.

```
 penumbra half-width = source size × distance behind the wall's end ÷ distance from the source to that end
   light: source = 0.35 tile disc     sun: 0.08 per tile behind the wall, tip fades over the last 25 %
```

Each source draws its segments' shadows into a mask (max blending, so overlaps never darken twice), then the light is drawn through it. Props with `blocks_light` cast too ([hierarchy.md](hierarchy.md#prop-shadows)). Inside any area, a light's shadows keep 30 % of it (still banded), masked to the area the light stands in, up to where light stops in a thick wall ([areas.md](areas.md#outline)). Walls and props on hidden layers cast nothing.

**Walls are above the shadows** (Mateus 2026-12-18): a wall's sprite is never darkened by its own shadow, which starts on the floor past the drawn wall. The mask has a channel each for the floor, wall pixels and blocking props' pixels, so each can be shaded by its own rule. For wall pixels:

| Source | What shades a wall pixel |
|---|---|
| Placed light | Other walls only. A pixel is judged by the wall it belongs to: by the point beside it on that wall's grid line, on the light's side. So a wall behind another stays dark, joined walls don't shade each other's face toward the light, and where they meet the lit one wins. A light on a wall's own line isn't blocked by it. Props are lower than walls and never shade them. |
| Sun | Only a roof over it; a thick wall is roofed as far in as its area reaches. Only trees are taller ([trees.md](trees.md#rendering)); nothing else reaches a wall's top. |

| Decision | Why |
|---|---|
| One shadow per caster with a computed penumbra, not several averaged copies (Mateus 2026-12-17) | Averaging 8 hard copies showed as stacked shadows when they spread apart (long sun shadows); one shadow with a real penumbra is calm at any length. |
| Computed per art pixel | Edges stay on the pixel grid like the art. |
| Max blending into one mask per source | Overlapping shadows from several walls never darken twice. |
| Fill = 30 % of the light in its shadow, only in the light's own area (room, or building cells outside rooms) | Pure black indoors reads fake; the fill stands for light bouncing off walls, which stays in the room. Outdoors has no walls to bounce off. |
| Hidden layers cast no shadows, but still block movement | What the GM can't see must not leave unexplained shadows; hiding a layer to work under it must not change where tokens can go. |
| Wall pixels pick their own mask channel, found from a copy of the wall sprites (Mateus 2026-12-18) | Shading only the floor keeps every wall whole; using the sprites themselves fits any wall art up to ½ tile thick. |
| Wall pixels judged at the wall's line, not where they lie (2026-12-22) | Judged where they lie, walls joined at a corner cut dark wedges into each other. |
| Fixed source size and fill strength | One look for every light; settings later are one uniform each. |

## Sun

One directional source lights the whole map: the sun by day, the moon by night. Where it reaches, a cell gets sky + sun; in a wall's shadow, only sky. Placed lights add on top of both.

```
 lit = sky + sun * (1 - shadow) * facing     shadow: 0–1 from the shadow mask
                                             facing: 1 on flat pixels, normal maps shade props
```

Walls and blocking props stand up from the ground, so their shadow is the outline pushed away from the source by `height / tan(elevation)`: short at noon, long at dawn and dusk.

| Height | Tiles |
|---|---|
| Edge walls, light-blocking terrain | 1 |
| Props with `blocks_light` | 0.5 |

| Decision | Why |
|---|---|
| A directional source, not a flat ambient | Walls cast shadows that move with the time of day, which a flat ambient can't. |
| Shadows only keep the sky light, a separate color and level | Shadows read as cool sky-lit areas (blue at day, dark at night) instead of black holes. |
| Moon replaces the sun from 18:00 to 6:00, same rules, faint (Mateus 2026-12-17) | Moonlit shadows sell a night scene; one code path all day. |
| Same shadows as lights ([Shadows](#shadows)), plus a fading tip | One shadow look for the whole map (Mateus 2026-12-17); a long dawn shadow doesn't end in a hard block. |
| Fixed heights per kind, no per-wall height | Enough for believable shadows; a height setting later is one field. |
| Shadow length capped at 6 tiles | Near the horizon shadows would cross the map; the source is faint there anyway. |
| Thick wall tops and props stay lit over their own shadow | From above, a wall's top is in the sun; the shadow starts at its edge. |
| Shadows use Rust's full blocking outline, not the half-tile-eroded light edges | The sun is above the wall, so the shadow starts at the wall's edge; the erosion is for lights on the ground. |
| Edge walls cast from their grid line, but their sprites stay lit ([Shadows](#shadows), walls above the shadows) | The shadow starts on the floor at the wall; the wall itself reads as its lit top. |
| Props with a normal map are shaded by the sun's direction and elevation | Same relief as with placed lights. |
| White sky at 100 % still skips the light pass, when the map has no areas | Sky alone already lights everything fully, so shadows can't show. |

## Pipeline

```mermaid
flowchart LR
  R[Rust: light edges per chunk] --> C[Edge cache, dropped when tiles or walls change]
  RS[Rust: shadow outline + solid cells per chunk] --> SC[Sun cache, same invalidation]
  P[Props that block light: image outlines] --> LM & SM
  C --> LM[Per light: shadow wedges behind each segment, penumbra shader, cached]
  S[Time, north, sun] --> SM[Sun mask: outlines pushed away from the sun; wall tops cut out]
  SC --> SM --> SP[Sun quad: sun * unshadowed * facing]
  A[Sky] --> T[Light texture, screen-sized, cleared to sky]
  SP --> T
  LM --> M[Light square: banded falloff * unshadowed, + 30 % fill in its area]
  M -- one light at a time, additive --> T
  T --> X[Multiply over map layers] --> O[Editor gizmos on top]
```

| Decision | Why |
|---|---|
| Shadow geometry in TS from Rust's edges, one mask texture reused light by light | Grid-free shadows, rebuilt only when a light or nearby wall changes; memory stays one screen-sized texture however many lights. |
| Edge walls block on their grid line, except through windows and open doors ([openings.md](openings.md#what-it-blocks)) | That is where the wall stands; its sprite stays whole ([Shadows](#shadows)). |
| Thick walls block half a tile inside the blocking cells (Rust erodes the blocking area by ½ tile) | The edge of rock and cliffs shows lit instead of a black cutout. |
| A blocking strip too thin to keep a core after erosion (one cell wide) blocks along its center line | It still stops light instead of vanishing. |
| Old shadow shapes stay on screen until the new ones arrive from Rust | Shadows don't blink on every edit. |
| Singles block nothing | Same rule as [walls.md](walls.md). |
| Props with `blocks_light` add their outline's edges, and their own pixels read their own mask channel ([hierarchy.md](hierarchy.md#prop-shadows)) | Props move often, so their edges stay in TS and only shadows near a changed prop are rebuilt. |

## Editor

```
Layers                         Lights
 Ground                         ┌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌┐
   ● Light 1          4/8       ┆ ● Drag onto the map  ┆
   ● Light 2          1/3       └╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌┘
                                Light 2 on Ground  [🗑]   (only while a light is selected)
                                Bright ▬▬○──── 4   Dim ▬▬▬▬○── 8
                                Intensity ▬▬▬▬▬▬○ 100%
                                Color ■   Anim [None ▾]
                                [✓ Casts shadows] [ Hidden] [✓ On]
```

| Input | Action |
|---|---|
| Drag the light card onto the map | Places a default light (torch-like, 4/8) on the selected layer, where it is dropped, and selects it. It previews under the pointer while dragging; Esc cancels. |
| Click a light on the map or under its layer | Selects it (and its layer); its settings show in the panel. Esc deselects and hides them. |
| Drag a light / a ring of the selected light | Move it / resize bright or dim. |
| S (lights mode) | Toggles snap mode: positions snap to cell centers, radii to whole tiles. Free by default. A hint at the bottom center says so while a light is selected or being placed. |
| Delete, right-click a light, or its trash button in the layers panel | Remove it. Erasing cells also removes the layer's lights on them. |
| Lightbulb in the top bar (Shift+L) | Preview lighting. Off by default in the editor; the player view always has it on. |

| Decision | Why |
|---|---|
| Free placement by default, snap on demand | Lights are often placed on props (a lamp on a table), not on cell centers. |
| One default light instead of presets; settings only for the selected light | Fewer concepts: drop a light, then tune it. |
| Drag and drop from the panel | Placing is a deliberate act, so clicks on the map only select. |
| Locked layers: lights can be selected, not changed | Same guard as tiles and walls. |

The settings panel is the object inspector, shared with props and effects ([hierarchy.md](hierarchy.md#selection-and-tabs)); Hidden belongs to the object. Light icons always show in the editor; rings show for the selected light only. Neither is drawn in the player view. Drags and sliders preview in the mirror and commit one `EditObject` on release.

## Play mode (to be decided)

Token vision (line of sight and light, darkvision), lights carried by tokens, fog of war (visible / explored / unknown), what Rust strips from player data, and the GM's view during play.
