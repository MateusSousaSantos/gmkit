# Particle effects

Built 2026-12-21 (Mateus took every recommended pick). Small looping effects placed on the map to make it feel alive: embers over a brazier, smoke from a chimney, fireflies over a pond. Map-wide rain, snow and fog are in [weather.md](weather.md).

## Model

An emitter is a third optional part of a map object ([hierarchy.md](hierarchy.md)), beside the sprite and the light. A brazier is a sprite + a light + embers; a bare chimney smoke is an object with only the particles part.

```rust
struct ObjParticles {
  effect: LibraryId,   // a preset from the effects manifest: builtin:effects/embers
  offset: (f32, f32),  // tiles from the object's center, turned and scaled with it (like ObjLight.offset)
  radius: f32,         // tiles; 0 = a point. Where particles are born
  density: f32,        // 0–1, shown as 0–100 %; scales the preset's spawn rate
  tint: Option<u32>,   // 0xRRGGBB; None = the preset's colors. Only for presets marked tintable
  on: bool,            // switched off without deleting
}
// MapObject { ..., sprite, light, particles: Option<ObjParticles> }
```

| Decision | Why |
|---|---|
| A part on `MapObject`, not a new list | Same id, selection, move, delete, hidden, layer and draw order as props and lights; a torch's embers move and go out with the torch. |
| The GM picks a preset and tunes only where, how big, how dense, and color | Particle systems have dozens of knobs; tuning them is art work, not GM work. Presets keep every map looking good. |
| `radius` is a circle, 0 = point | Smoke and drips come from a spot, dust and fireflies fill a space. One slider plus a ring on the map, like a light's dim ring. |
| `tint` only on presets that allow it | Magic motes in any color make sense; brown smoke or green fire would look broken. |
| Edited with `EditObject`; no new command | Undo, save and sync already work for object parts. |
| Rust clamps radius to 0–20 tiles and density to 0–1, and rejects an unknown effect | Same validation as lights. |
| Particles are never synced, only the part is | Each view simulates its own; players see the same effect, not the same specks. No traffic. |

## Effects manifest

`library/effects/effects.json` lists the presets, like props ([library.md](library.md)). Each entry is the full recipe; the GM never sees these fields.

```json
[
  { "id": "embers", "name": "Embers", "tag": "fire", "sprite": "spark.png", "glow": true,
    "rate": 6, "life": [1.2, 2.5], "speed": [0.4, 1.0], "dir": -90, "spread": 25,
    "gravity": -0.2, "wind": 0.3, "size": [1, 2], "colors": ["#ffd070", "#ff6020", "#40100000"] },
  { "id": "smoke", "name": "Smoke", "tag": "fire", "sprite": "puff.png",
    "rate": 2, "life": [3, 5], "speed": [0.2, 0.4], "dir": -90, "spread": 15,
    "grow": 3, "wind": 1, "colors": ["#808080a0", "#60606000"] }
]
```

| Field | Meaning |
|---|---|
| `sprite` | Small PNG in `effects/`, 32 px per tile like all art; may be a strip of frames (`frames`). |
| `rate` | Particles per second at 100 % density, per tile of area for `radius > 0` (minimum one point's worth). |
| `life`, `speed`, `size`, `spread` | Random ranges (tiles, seconds, art pixels, degrees). |
| `dir`, `gravity`, `wind` | Start direction (screen, -90 = up the map), pull per second, how much map wind pushes it (0–1, [weather.md](weather.md#model)). |
| `grow`, `colors` | Size multiplier over life; color ramp over life (last stop usually transparent). |
| `glow` | Drawn above the light pass, unlit (fire, sparks, fireflies, magic). |
| `tintable` | The GM may set a tint. |
| `cap` | Most live particles for one emitter; default 200. |

First set of presets:

| Preset | Tag | Glow | Notes |
|---|---|---|---|
| Embers | fire | yes | rise, drift with wind |
| Sparks | fire | yes | fast bursts that fall |
| Smoke | fire | no | rises, grows, drifts with wind |
| Steam | water | no | short, pale smoke |
| Water drips | water | no | fall in place, tiny splash ring |
| Bubbles | water | no | rise and pop (cauldrons, swamps) |
| Fireflies | nature | yes | wander inside the radius, blink |
| Falling leaves | nature | no | flutter down and fade; tintable (autumn) |
| Dust motes | ambient | no | slow drift, very faint |
| Ash | ambient | no | grey flakes falling slowly |
| Mist | ambient | no | big soft puffs: a local fog bank |
| Magic motes | magic | yes | swirl and fade; tintable |

A prop entry in `props.json` may give a default `particles` (`effect` slug, `offset`, optional `radius` and `density`, else the preset's), copied on placement like its default `light`. The brazier ships with embers.

Other recipe fields: `burst` (particles per spawn), `drag`, `motion` (`straight`, `wander`, `sway`), `spin`, `flicker`, `frames`, and `radius` / `density` (defaults for a new emitter). Rust rejects a recipe with bad ranges or colors, and a prop that names an unknown effect. The art is placeholder, drawn in code style: white or gray sprites colored by the ramp.

| Decision | Why |
|---|---|
| Presets in a manifest, not hard-coded | New effects are data plus a sprite; same pattern as terrains, walls and props. |
| Mist is a particle preset, not weather | Local fog over a swamp or a cave mouth is a placed thing; map-wide fog is weather. |

## Rendering

```mermaid
flowchart TD
  Obj[Objects with a particles part, on, layer visible] --> Cull{In view + 2 tiles?}
  Cull -- no --> Sleep[Not simulated]
  Cull -- yes, just entered --> Warm[Pre-run for one life span]
  Cull -- yes --> Sim[Simulate in TS: spawn, move, age, cull]
  Warm --> Sim
  Sim --> G{Preset glow?}
  G -- no --> PC[Layer's particle container, above its props] --> Lit[Lit by the light pass]
  G -- yes --> GC[Glow container, above the light pass, below roofs]
  Cap[Global budget 4000 live particles] --> Sim
```

| Decision | Why |
|---|---|
| Simulated on the CPU in TS, drawn with Pixi 8 `ParticleContainer` (one per layer + one glow) | A few thousand quads is cheap there; one draw call per container. No custom shader needed. |
| Unlit particles sit in their layer, above its props; lit by the light pass | Smoke at night is dark, smoke by a lamp shows. The layer's visibility and opacity apply. |
| Glow particles draw above the light pass, unlit, additive | An ember or firefly is its own light; multiplied by darkness it would vanish at night. They don't light the floor; put a light on the object for that. |
| Both stay below roofs | Embers inside a house aren't seen through its roof. |
| Off-screen emitters sleep; entering the view pre-runs one life span | Big maps cost nothing off screen, and smoke never starts from nothing as you pan. |
| A global budget lowers every emitter's rate evenly when exceeded | A map full of fireflies degrades, it doesn't stutter. |
| Particle positions snap to art pixels | Same crisp pixel-art look as sprites. |
| Paused when the window is hidden | No CPU burned in the background. |

## Editor

| Input | Action |
|---|---|
| Effects tab (F) | Grid of preset cards with a small looping preview, grouped by tag. Drag a card onto the map: a bare emitter object on the selected layer, selected. |
| Inspector "Particles" section, on any object | Add effect (starts as Smoke) / Remove, Effect dropdown, Radius, Density, Tint (if allowed, with Reset), Offset (when the object has a sprite or light), On. |
| Map | A diamond icon in the effect's color at the emitter; the selected one shows its radius ring, draggable (whole tiles in snap mode). Same select, move, delete gestures as lights. |
| Sparkles view button (Shift+F), beside grid, lighting and roofs | Animate particles and weather in the editor. Default on; the player view always shows them. |

| Decision | Why |
|---|---|
| Its own tab, like Lights | Lights and effects are both "drag a thing onto the map, then tune it"; a separate tab keeps both lists short. |
| Inspector section on any object, like "Add light" | Giving a prop smoke is one click, no second object to keep aligned. |
| A dropdown for the effect, not a modal | Twelve names fit in a list; the cards in the tab already show what each looks like. |
| Effects toggle in the view group | Moving specks are distracting while painting tiles; one click stills them. |

| One effect per object (Mateus 2026-12-21) | One inspector section and one ring; a combined look is a new preset. |

Code: `canvas/particles.ts` (`ParticlePass`), `tabs/EffectsTab.tsx`, inspector `ParticleFields`.

## Open questions

- Combined presets ("Campfire" = embers + smoke) need a recipe with several emitters.
- Sounds (crackle, rain) later, on the same objects?
