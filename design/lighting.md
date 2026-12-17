# Lighting

Lights live on layers, render as a banded light texture multiplied over the layers, and stop at walls. This doc covers the editor; play mode (token vision, fog of war) is decided later.

## Model

A light is the light part of a map object ([hierarchy.md](hierarchy.md)): a bare light is an object with only that part, a torch is a prop with one.

```rust
enum LightAnim { None, Flicker, Pulse }
struct ObjLight {
  offset: (f32, f32),    // tiles from the object's center, before its turn and scale
  bright: f32, dim: f32, // radii in tiles, 0 ≤ bright ≤ dim
  color: u32,            // 0xRRGGBB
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
| Edited with the object's `EditObject` ([hierarchy.md](hierarchy.md#commands)) | One command for props and lights. |
| Ambient color + level in `MapSettings` ([map-settings.md](map-settings.md)), edited by `EditMap`, set by hand or from a time of day | Map-wide, so it lives with the other map settings; no new command. |

## Look

Banded falloff: full light inside `bright`, then 7 steps down to dark at `dim` (70 %, 60 % … 10 %). Distances are measured to the art pixel, so bands are pixel-aligned like the art. Each band is ordered-dithered (8×8 Bayer) into the next across its whole width, so the falloff reads as a pixel-art gradient.

| Decision | Why |
|---|---|
| 8 bands (full + 7 steps of 10 %), fixed in the shader | Keeps the step at `bright` so bright vs dim stays readable; blending across the whole band hides the rings that dithering only the band edges showed (Mateus 2026-12-17, over 5 % steps or one fade from 100 %). A setting later is one uniform. |
| Bayer dither across each whole band, anchored to world pixels | Hides the steps in a pixel-art way; the pattern stays put when panning or flickering. Shafts get it too. |
| Lights add, then the sum multiplies the scene | Overlapping lights brighten; cost scales with lights, not tiles. |
| Flicker and Pulse change intensity from a time value | No CPU work beyond one uniform per light. |
| Ambient white at 100 % (midday) skips the light pass | Outdoor maps cost nothing. |
| Props with a normal map are shaded by light direction ([normal-maps.md](normal-maps.md)) | Relief on props without touching the flat look of everything else. |

### Shadows

A shadowed light is a small disc (radius 0.35 tile), not a point: 8 visibility polygons from points on that disc, each adding an eighth of the light, so shadow edges fade smoothly. Edges fade in dithered steps, wider the farther they are from the wall. Inside an area with its own ambient, shadows keep 30 % of the light (still banded): the polygons' complements fill at 30 %, masked to the area cells the light stands in.

| Decision | Why |
|---|---|
| Soft edges by averaging the disc's samples (each adds 1/8) | Calm on the eye at any zoom (Mateus 2026-12-16). Picking one sample per pixel by Bayer made stripes and moiré on long shadows; a smooth edge was preferred over noise grain. Fully lit pixels sum to the same banded level. |
| Fill = 30 % of the light in its shadow, only in the light's own area (room, or building cells outside rooms) | Pure black indoors reads fake; the fill stands for light bouncing off walls, which stays in the room. Outdoors has no walls to bounce off. |
| Fixed disc size and fill strength | One look for every light; settings later are one uniform each. |

## Pipeline

```mermaid
flowchart LR
  R[Rust: light edges per chunk] --> C[Edge cache, dropped when tiles or walls change]
  P[Props that block light: image outlines] --> V
  C --> V[8 visibility polygons per light, cached]
  L[Lights in mirror] --> V
  V --> M[8 lit + 8 fill meshes per light: banded falloff shader, additive]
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
| Props with `blocks_light` add their outline's edges and are relit on their own pixels ([hierarchy.md](hierarchy.md#prop-shadows)) | Props move often, so their edges stay in TS and only polygons near a changed prop are rebuilt. |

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

The settings panel is the object inspector, shared with the Props tab ([hierarchy.md](hierarchy.md#selection-and-tabs)); Hidden belongs to the object. Light icons always show in the editor; rings show for the selected light only. Neither is drawn in the player view. Drags and sliders preview in the mirror and commit one `EditObject` on release.

## Play mode (to be decided)

Token vision (line of sight and light, darkvision), lights carried by tokens, fog of war (visible / explored / unknown), what Rust strips from player data, and the GM's view during play.
