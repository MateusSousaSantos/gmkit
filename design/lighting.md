# Lighting

Lights live on layers, render as a banded light texture multiplied over the layers, and stop at walls. This doc covers the editor; play mode (token vision, fog of war) is decided later.

## Model

```rust
type LightId = u32;
enum LightAnim { None, Flicker, Pulse }
struct Light {
  id: LightId,
  pos: (f32, f32),      // tile units; free, or a cell center in snap mode
  bright: f32, dim: f32, // radii in tiles, 0 ≤ bright ≤ dim
  color: u32,           // 0xRRGGBB
  anim: LightAnim,
  shadows: bool,        // false = a glow that ignores walls
  hidden: bool,         // GM only; never sent to players
  on: bool,             // switched off without deleting (a torch put out)
}
struct Layer { ..., lights: Vec<Light> }   // ids unique across the map
```

| Decision | Why |
|---|---|
| Lights belong to a layer and are listed under it in the layers panel | One hierarchy for everything placed; hiding or removing a layer hides or removes its lights. Light up every layer regardless. |
| Bright + dim radius in tiles | How GMs already think (torch 4/8); play mode can read "in dim light" from it. |
| One `EditLight { layer, old: Option<Light>, new: Option<Light> }` | Add (`old: None`), change and delete in one shape; undo swaps them. Rust assigns the id on add. |
| Ambient color + level in `MapSettings` ([map-settings.md](map-settings.md)), edited by `EditMap` | Map-wide, so it lives with the other map settings; no new command. |

## Look

Banded falloff: full light inside `bright`, then 3 steps down to dark at `dim` (60 %, 40 %, 20 %). Distances are measured to the art pixel, so band edges are pixel-aligned like the art. Each band edge is a 16 px ordered-dither fringe (8×8 Bayer).

| Decision | Why |
|---|---|
| 4 bands, fixed in the shader | Suits 32 px pixel art and makes bright vs dim readable. A setting later is one uniform. |
| Bayer dither on band edges, anchored to world pixels, at most half a band wide | Hides the hard steps in a pixel-art way; the pattern stays put when panning or flickering. Shafts get it too. |
| Lights add, then the sum multiplies the scene | Overlapping lights brighten; cost scales with lights, not tiles. |
| Flicker and Pulse change intensity from a time value | No CPU work beyond one uniform per light. |
| Ambient Day (white, 100 %) skips the light pass | Outdoor maps cost nothing. |

## Pipeline

```mermaid
flowchart LR
  R[Rust: light edges per chunk] --> C[Edge cache, dropped when tiles or walls change]
  C --> V[Visibility polygon per light, cached]
  L[Lights in mirror] --> V
  V --> M[One mesh per light: banded falloff shader, additive]
  A[Ambient] --> T
  M --> T[Light texture, screen-sized, cleared to ambient]
  T --> X[Multiply over map layers] --> O[Editor gizmos on top]
```

| Decision | Why |
|---|---|
| Visibility polygons by ray casting in TS, against Rust's edges | Crisp, grid-free shadows; only recomputed when a light or nearby wall changes. |
| Edge walls block on their grid line | Only the half of a wall sprite facing the light is lit: from above, the lit inner face of a room. |
| Thick walls block half a tile inside the blocking cells (Rust erodes the blocking area by ½ tile) | The edge of rock and cliffs shows lit instead of a black cutout. |
| Singles block nothing | Same rule as [walls.md](walls.md). |

## Editor

```
Layers                         Lights
 Ground                         ┌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌┐
   ● Light 1          4/8       ┆ ● Drag onto the map  ┆
   ● Light 2          1/3       └╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌┘
                                Light 2 on Ground  [🗑]   (only while a light is selected)
                                Bright ▬▬○──── 4   Dim ▬▬▬▬○── 8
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

Light icons always show in the editor; rings show for the selected light only. Neither is drawn in the player view. Drags and sliders preview in the mirror and commit one `EditLight` on release.

## Play mode (to be decided)

Token vision (line of sight and light, darkvision), lights carried by tokens, fog of war (visible / explored / unknown), what Rust strips from player data, and the GM's view during play.
