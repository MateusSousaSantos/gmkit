# Tile Variety

A large area of one terrain repeats the same 32×32 full tile (mask 15) in a visible grid. Four ways to break that up, ranked by value for effort.

## Options

| Option | What it does | Art needed | Cost | Verdict |
|---|---|---|---|---|
| **A. Noise tint pass** | World-space noise slightly darkens and lightens the layer in large soft patches. | None | One filter per terrain layer, ~1 extra GPU pass | **Do first.** Works on every terrain today. |
| **B. Tile variants** | Each display tile with mask 15 picks one of several full-tile drawings by a hash of its position. | A 3×3 `_variants` sheet per terrain | Free at runtime (texture swap, still batched) | **Do second.** Biggest gain, but waits on art. |
| C. Detail scatter | Small decals (tufts, pebbles, flowers) placed on interior cells by hash. | A few 32×32 decal sprites per terrain | One extra sprite per decorated cell | Later. Overlaps with manual props. |
| D. Edge shadow / AO | Darkens floor along walls and higher terrains for depth. | None (generated) | One mask pass | Later, after [walls.md](walls.md) and lighting land. |

Variants fix the repeated *shape*; noise fixes the flat *colour*. Together they cover most of the problem, so A + B is the recommendation.

## A. Noise tint pass

```mermaid
flowchart LR
  Chunks[Layer chunks] --> Layer[Layer container]
  Layer --> F[Noise filter: color × tint at world px]
  Cam[Camera matrix] --> F
  Seed[Map seed] --> F
  F --> Scene[Scene texture] --> Light["Lighting: scene × light (lighting.md)"]
```

| Decision | Why |
|---|---|
| A Pixi `Filter` on each layer container, not a per-sprite shader | Sprites keep batching per atlas. Cost is per layer, not per tile. |
| Noise sampled at `floor(world px)` via the inverse camera matrix | Anchored to the map, so it doesn't swim when panning, and each art pixel gets one value, so pixel art stays sharp at any zoom. |
| Two octaves of value noise: ~10-tile patches + ~3-tile detail | Large patches kill the grid look; the small octave stops patches looking like blobs. |
| Output quantized to 4 steps with a 4×4 Bayer dither (arithmetic form, compiles as GLSL ES 1 and 3) | Smooth gradients look wrong on pixel art; dithered steps read as hand-painted shading. Zoomed out it is smooth ([lighting.md](lighting.md#look)). |
| Tint = value ±10% only (r, g, b scaled equally); hue and saturation unchanged | The art's painted colours stay exact. Mateus chose this over a warm/cool hue shift and over a value+saturation ramp (2026-12-09). |
| Strength is one map-wide value (`MapSettings.variation`, default 1), edited in [map-settings.md](map-settings.md) | A map reads as one place; per-layer strength was a knob nobody needed. |
| Terrain layers only; tokens, props and UI are never tinted | Agreed with Mateus. Every tiled layer is a terrain layer. |
| Filter is detached when strength is 0 | No extra render pass for layers that don't use it. |
| `MapView.setVariationEnabled(on)` switches it off for all layers; no UI | A map-wide off switch (e.g. clean exports) can get a button later without touching the shader. |
| Seed from coordinates + `MapSettings.seed` (random on new maps) | GM view, second screen and browser players all compute the same pattern; nothing is sent per tile. |
| Applied before lighting, inside the scene texture | It is albedo variation. Lights and fog multiply over it unchanged, so [lighting.md](lighting.md) needs no change. |
| Works with `cacheAsTexture` at low zoom | The filter sits on the layer, above the cached chunks. |

Per-terrain strength (water 0.3, stone 0.5) is not possible with one filter per layer. If needed later, move the tint into a custom batch shader that reads a per-sprite strength attribute.

## B. Tile variants

```mermaid
flowchart LR
  T[Display tile x,y] --> M{mask == 15?}
  M -- no --> E[Edge sprite, as today]
  M -- yes --> V{has _variants sheet?}
  V -- no --> F[Atlas full tile]
  V -- yes --> H["h = hash(x, y, seed)"] --> W[Pick 1 of 9 by weight] --> S[Variant sprite]
```

| Decision | Why |
|---|---|
| Variants only for mask 15 (full tile) | Interior tiles are what repeat. Edge tiles are already varied by their neighbours, and 16× more art is not worth it. |
| Separate file `<atlas>_variants.png` next to the atlas, 96×96 = 3×3 full tiles (e.g. `grass.png` + `grass_variants.png`) | Mateus's convention. The 4×4 atlas format stays unchanged; adding variants is dropping in one file, no manifest edit. |
| When a terrain has a variants sheet, every full tile is one of its 9 variants; the atlas's own full tile is not used | The sheet is the whole pool, so the artist decides how often the plain tile appears by drawing it into the sheet. |
| Picked by a hash of display tile coords + map seed, never stored | No data, no undo, no sync. Repainting a cell gives back the same look. |
| Empty variant cells are skipped | A sheet with fewer than 9 drawings still works. |
| Wrong sheet size stops the app at startup, like other manifest errors | Developer-maintained art; failing loudly beats silently ignored variants. |
| Optional manifest field `"variant_weights": [3, 3, 1, ...]` (one per variant, row by row) | Rare tiles (rocks, flowers) without redrawing. Default: all equal. |
| Optional `"flip": true` lets full tiles mirror horizontally by hash | Doubles variety for free on symmetric art like grass or sand; off by default because it breaks directional art such as planks. |
| Variants sheet, weights and flip live on the library entry, not on the map's `Terrain` | They describe the art, so changing them updates every map, like redrawing the PNG does. |
| Built-in terrains only for now | User imports are a single PNG; importing a variants sheet can come later. |

## C. Variant chances UI

The GM sets how often each variant appears, per terrain, from a modal opened by the variants badge (stack icon and count) in the corner of the terrain's swatch, the same badge and modal props use ([editor-tools.md](editor-tools.md#variants)).

```
Tileset                      ┌ Grass variants ──────── ✕ ┐
[grass][sand][water]...      │ Chance of each    Reset   │
[⇄ Variants]                 │ [img]  [img]  [img]       │
                             │ ▬▬▬○   ▬▬○─   ○───        │
                             │ 18%    12%    0%   ...    │
                             │ Preview                   │
                             │ [12×6 patch of full tiles]│
                             └───────────────────────────┘
```

Every terrain with a variants sheet shows the badge, painted with or not.

```mermaid
flowchart LR
  Slider[Weight slider moves] --> Prev[Mirror preview: re-pick visible full tiles]
  Release[Release] --> Cmd["EditTerrain (variant_weights)"] --> Rust[Rust: validate, apply, undo stack, sync]
  Rust --> Views[All views re-pick]
```

| Decision | Why |
|---|---|
| Weights stored per map on the layer's `Terrain` (`variant_weights: Option<Vec<u32>>`) | Different maps want different looks (a rocky pass vs. a meadow). Built-in `terrains.json` is bundled read-only, so a global edit would need a separate override file anyway. |
| `None` = use the library default (`variant_weights` in the manifest, else all equal) | Old maps and untouched terrains follow the art; "Reset" just sets `None`. |
| Edited with the existing `EditTerrain` command | Undo, save and second-screen/network sync come for free; no new command. |
| Each weight is 0–10 on a slider (wider when a library default is above 10), label shows the resulting % | Whole numbers are easy to reason about; % makes the effect obvious. 0 hides a variant on this map. |
| All 0 is rejected (Rust) | Nothing to pick; the UI keeps at least one above 0. |
| Live preview while dragging, one command on release | Same pattern as opacity and variation sliders. |
| Badge only on terrains with a variants sheet | No clutter for terrains without variants. |
| Sliders live in a modal, not inline in the sidebar | Keeps the Tiles tab short; the modal has room for a preview. |
| Preview patch picks tiles with the map's hash, seed and flip, from the live weights | Shows the real mix while dragging, without hunting for a grass area on the map. |
| Weights apply per layer's terrain | Terrains are per layer already; the same grass on two layers can differ. Rarely matters. |

## Not doing

- Smooth (undithered) Perlin noise: looks like a blur filter on pixel art.
- Random variant stored per cell: bloats saves and makes undo/sync carry cosmetic data.
- Rotating tiles: top-down art usually has a light direction, so rotation shows.

## Changes

| Area | Change |
|---|---|
| `map.rs`, `command.rs` | `MapSettings` (`seed`, `variation`) edited by `EditMap`, see [map-settings.md](map-settings.md) |
| `library.rs` | Finds `<atlas>_variants.png` (96×96) and registers it as `builtin:terrain/<id>_variants`; `variants`, `variant_weights`, `flip` on `LibraryEntry` |
| `canvas/variation.ts` (new) | `VariationFilter`: value noise, Bayer dither, camera uniform updated on pan/zoom |
| `dualgrid.ts` | `TerrainTextures`, `findVariantCells`, `hash2`, `pickTile` |
| `MapView.ts` | One filter per layer; sprites centre-anchored so variants can mirror |
| `map.rs`, `command.rs` (C) | `Terrain.variant_weights: Option<Vec<u32>>`; `EditTerrain` rejects all-zero weights |
| `VariantWeights.tsx` (new, C) | Variants modal: sliders and preview, opened from the swatch badge |
| `MapView.ts` (C) | Map weights override library weights; changing them re-picks visible chunks |

Constraint: the filter must be the layer container's only filter, with no filtered ancestor, because its vertex shader reads the screen position from `uOutputFrame`.
