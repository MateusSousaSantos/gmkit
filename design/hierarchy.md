# Hierarchy: layers, lights and props

Built 2026-12-13. Replaces `Layer.lights` and the planned `Layer.props` with one list of map objects per layer.

## Model

A placed thing is one **object** with optional parts. A lamp post is a sprite part plus a light part; a bare light is only a light part; a table is only a sprite part.

```rust
type ObjectId = u32;                 // unique across the map (Map.next_object_id, replaces next_light_id)
struct MapObject {
  id: ObjectId,
  name: Option<String>,              // shown in the hierarchy; falls back to the asset name or "Light 3"
  pos: (f32, f32),                   // tile units, free; snap is an editor option
  rotation: f32, scale: f32,
  hidden: bool,                      // GM only, never sent to players (was Light.hidden)
  sprite: Option<LibraryId>,         // a prop from the library, drawn centered on pos
  light: Option<ObjLight>,           // the old Light minus id/pos/hidden, plus offset
  particles: Option<ObjParticles>,   // a looping effect, particles.md
  point: Option<Point>,              // what players can find here, prepare.md
  blocks_light: bool,                // the sprite's outline stops light: the prop casts a shadow
}
struct ObjLight { offset: (f32, f32), bright, dim, color, intensity, anim, shadows, on }
struct Layer { ..., objects: Vec<MapObject> }   // order = draw order, index 0 = bottom
```

```mermaid
flowchart TD
  Map --> Layer
  Layer --> T[tiles, walls: painted]
  Layer --> O[objects: placed, in draw order]
  O --> S[sprite part] --> Props[layer's prop container]
  O --> L[light part] --> LP[light pass]
  S -- blocks_light --> Oc[outline] --> LP
```

| Decision | Why |
|---|---|
| One object type with optional parts, not separate props and lights | One id space, one selection, one move/delete path, one command and one hierarchy row type. "Can a prop emit light?" stops being a feature: it is a prop with a light part. |
| Props can emit light | Torches, lamps and braziers are the common case; the light moves, hides and deletes with its prop. |
| `ObjLight.offset` from `pos`, rotated and scaled with the object | The flame sits at the top of a torch sprite, not its center. |
| `ObjLight.on` stays on the light part | A torch put out keeps its sprite. |
| `hidden` moves to the object | A hidden trap prop and a hidden light follow one rule. |
| An object with no parts is rejected by Rust | Nothing invisible and unselectable can exist. |
| Rust clamps scale to 0.25–8× and light radii to 60 tiles | Keeps values usable; the same limits apply to manifest lights. |
| `Vec` order is draw order (no `z` field) | Same rule as layers. Lights ignore it; they add up in the light pass. |
| Named `MapObject` (TS and Rust) | `Object` shadows the JS global. |
| Tokens stay separate ([tokens.md](tokens.md)) but reuse `ObjLight` | They stand over every layer and carry a ficha; a token carrying a torch uses the same light part. |

## Library defaults

Props come from the library's prop manifests ([library.md](library.md#prop-manifests)). An entry may give a default light (`offset`, radii, color, anim, shadows); dropping the prop copies it onto the object.

| Decision | Why |
|---|---|
| Copied on placement, not linked | Each torch can be tuned or put out on its own; editing the library never changes placed maps. |

## Commands

| Command | Replaces | Note |
|---|---|---|
| `EditObject { layer, old: Option<MapObject>, new: Option<MapObject> }` | `EditLight`, planned `AddProp`/`RemoveProp`/`MoveProp` | Add, change, delete; same shape as today's `EditLight`. Rust assigns the id on add. |
| `MoveObject { from_layer, from, to_layer, to }` | planned `z` edits | Drag in the hierarchy, within a layer or to another; keeps the id. `to` counts in the list after the removal. |

`EditObject` carries the list index, so undoing a delete puts the object back at its place in the draw order. Erasing cells removes objects whose `pos` is on them, but not bare points. Locked layers reject both commands, except edits that only write about the map: a bare point, or an object's name and point ([prepare.md](prepare.md)); and except switching a light or effect on or off ([play.md](play.md)).

## Hierarchy panel

The layers list grows into a tree: each layer card expands to its objects, top row = drawn on top.

```
▾ Ground                 🔓 👁
    [🔥] Torch       ● 4/8  🗑
    [▦] Table               🗑
    ●   Light 3      ● 2/6  🗑
▸ Roof (12)              🔓 👁
```

| Decision | Why |
|---|---|
| One mixed list per layer, in draw order | It is the real stacking order, so dragging a row is how you put a rug under a table. |
| Row icon = sprite thumbnail, or a light-colored dot for a bare light; light parts add `● bright/dim` on the right | Type and light are readable at a glance without a filter. |
| Each layer collapses (chevron); the selected layer and the layer of the selected object open automatically | Maps with hundreds of props stay navigable. |
| Drag a row within a layer to reorder, onto another layer's card to put it on top there | Pointer events like the Areas list; dnd-kit already drives the layer cards around these rows. |
| Click a row = select the object and its layer; same as clicking it on the map | One selection, wherever it starts. |

## Selection and tabs

The editor FSM ([editor-state.md](editor-state.md)) holds one selected object.

| Decision | Why |
|---|---|
| Props (P) and Lights (L) are both draw targets; in either, clicks select, drag and delete any object | One set of map gestures for everything placed. |
| Selecting from another tab opens Props for a prop, Lights for a bare light; inside Props or Lights the tab stays | The tab follows the thing without flipping while working on several. |
| The selected object has a button beside it on the map that opens its options in a window, dragged by its title bar (Mateus 2026-12-29) | The options sit where the work is, and the Props tab keeps its room for the library. |
| The window follows the selection and closes when nothing is selected. It starts at the map's top right and remembers where it was dragged while the app runs | Several props can be tuned in a row; a fresh selection never covers the map by itself. |
| A bare light or effect shows its options in the Lights or Effects tab while one is open, without the button | Those tabs hold one card or a short list, so there is room. |
| The button sits right of the handles, left where the map ends, and hides while a tool paints something else | It never covers a handle or a cell being painted. |
| Every object has the same options (the inspector): name, a plain readout of position, turn and scale, Hidden, Light (add or remove on a prop; offset, radii, intensity, color, anim, shadows, on) | A torch is tuned in one place; "Add light" on any prop is how a prop starts emitting light. Placement is done on the map, so the options only report it. |
| The selected prop shows handles: a knob above its top edge turns it, its corners scale it | Turning and sizing happen where the prop is, like moving it. |
| Turning snaps to 15° (90° in snap mode), scaling to 0.25 steps; Shift drags freely | Furniture usually sits square; free values are still one key away. |
| Lights tab drags out a bare light; Props tab drags out library props (with their default light) and imports PNGs | Placing stays deliberate. |
| A dropped object goes on top of the selected layer's list | It lands visible, above what is already there. |
| The look picked on a prop card is remembered while the app runs, not saved | It is a palette choice, not map data. |
| Right-click, or the eraser, on an object in Props or Lights deletes it | Same gesture as erasing a tile. |
| Prop cards are a grid of 64 px thumbnails with the name below | Props are told apart by their look; tiny chips made them hard to recognize. |
| A prop with variants shows one card with a looks button (count) in its corner; it opens a modal with every look as a large thumbnail. Click picks the look the card places; dragging a look out places it at once | One card per thing keeps the list short, and looks need room to be compared; swatches were too small to tell or hit. |
| The inspector's Sprite section shows the selected prop's look as a button opening the same modal; picking swaps the look (undoable) | Fixing a bed's color after placing it is one click, and position, turn and scale stay. |
| Variants are picked by hand, never at random | Variants so far are colors chosen on purpose; random looks are what tile variants are for. |
| On the map: the selected prop's handles first, then light icons, the selected light's rings, then sprites (topmost layer and object first) | Handles stay usable over anything; a light sitting on a prop stays reachable. |
| S snaps an object's image to the grid: odd sizes to cell centers, even sizes to grid lines | A 2-tile table lands on two cells, a crate on one. |

Prop sprites draw above their layer's tiles and walls, so the light pass lights them.

## Prop shadows

A prop with `blocks_light` stops light at its outline: the convex hull of its image's opaque pixels, turned and scaled with the object. The whole outline blocks, so the floor under the prop is in its shadow; the prop's own pixels stay lit. This holds for lights and the sun.

| Decision | Why |
|---|---|
| A flag on the object, not a shape | The image already is the shape; nothing to draw or keep in sync when the look changes. |
| Outline = convex hull of pixels with alpha ≥ 50 %, computed in TS once per image | A barrel shadows round and a bed long without hand-made shapes. Concave props (an L-shaped counter) shadow a little too much; acceptable for furniture. |
| The shadow covers the floor under the prop (Mateus 2026-12-16) | Blocking only on the far side left lit floor showing through the prop's transparent parts (bed legs, round corners). |
| The prop's pixels, marked in the normal buffer ([normal-maps.md](normal-maps.md)), read their own channel of the shadow mask ([lighting.md](lighting.md#shadows)), without the prop's own shadow | A crate next to a torch keeps a lit top, with normal-map shading, while the floor under it stays dark. |
| Another prop shades it as a whole, when it stands between the light and the prop's center (for the sun: when its shadow reaches the center); walls shade it pixel by pixel | One cheap ray per pair of props; wall shadows are already in the mask. |
| Props standing on one another (a center inside the other's outline) don't shade each other, and one that doesn't block light is lit like the blocking prop it stands on | A plate on a table is as lit as the table. A rug under a bed is floor. |
| A light ignores its own object's outline and any outline it stands inside | A brazier lights the room instead of being boxed in by itself. |
| Default from the manifest (`castsShadows`, default on, per category or prop); toggled per object in the inspector (Sprite section, "Blocks light") | Most props stand on the floor; flat ones like rugs opt out. Each placed prop can still change it. |
| Outlines live in TS next to the textures, not in Rust's light edges | Rust doesn't decode prop images; Props don't stop sight either ([play.md](play.md)). |
| Hidden props block light in the editor too | Same as hidden lights: the editor previews the map as built. |
| Hidden props draw see-through in the editor; a hidden light's icon is hollow | The GM sees what players won't. |

