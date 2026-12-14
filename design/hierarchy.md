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
  // later: occluder: Option<Shape>  (props that cast shadows)
}
struct ObjLight { offset: (f32, f32), bright, dim, color, anim, shadows, on }
struct Layer { ..., objects: Vec<MapObject> }   // order = draw order, index 0 = bottom
```

```mermaid
flowchart TD
  Map --> Layer
  Layer --> T[tiles, walls: painted]
  Layer --> O[objects: placed, in draw order]
  O --> S[sprite part] --> Props[layer's prop container]
  O --> L[light part] --> LP[light pass]
  O -.later.-> Oc[occluder part] --> LP
```

| Decision | Why |
|---|---|
| One object type with optional parts, not separate props and lights | One id space, one selection, one move/delete path, one command and one hierarchy row type. "Can a prop emit light?" stops being a feature: it is a prop with a light part. |
| Props can emit light | Torches, lamps and braziers are the common case; the light moves, hides and deletes with its prop. |
| `ObjLight.offset` from `pos`, rotated and scaled with the object | The flame sits at the top of a torch sprite, not its center. |
| `ObjLight.on` stays on the light part | A torch put out keeps its sprite. |
| `hidden` moves to the object | A hidden trap prop and a hidden light follow one rule. |
| An object with no parts is rejected by Rust | Nothing invisible and unselectable can exist. |
| `Vec` order is draw order (no `z` field) | Same rule as layers. Lights ignore it; they add up in the light pass. |
| Named `MapObject` (TS and Rust) | `Object` shadows the JS global. |
| Tokens stay separate (play-mode.md) but reuse `ObjLight` | They have owners, vision and their own undo history; a token carrying a torch uses the same light part. |

## Library defaults

Props come from the library's prop manifest ([library.md](library.md#prop-manifest)). An entry may give a default light (`offset`, radii, color, anim, shadows); dropping the prop copies it onto the object.

| Decision | Why |
|---|---|
| Copied on placement, not linked | Each torch can be tuned or put out on its own; editing the library never changes placed maps. |

## Commands

| Command | Replaces | Note |
|---|---|---|
| `EditObject { layer, old: Option<MapObject>, new: Option<MapObject> }` | `EditLight`, planned `AddProp`/`RemoveProp`/`MoveProp` | Add, change, delete; same shape as today's `EditLight`. Rust assigns the id on add. |
| `MoveObject { from_layer, from, to_layer, to }` | planned `z` edits | Drag in the hierarchy, within a layer or to another; keeps the id. `to` counts in the list after the removal. |

`EditObject` carries the list index, so undoing a delete puts the object back at its place in the draw order. Erasing cells removes objects whose `pos` is on them. Locked layers reject both commands.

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
| Selecting from another tab opens Props for a prop, Lights for a bare light; inside Props or Lights the tab stays | The tab follows the thing without flipping between two tabs that show the same inspector. |
| Both tabs show the same object inspector: name, a plain readout of position, turn and scale, Hidden, Light (add or remove on a prop; offset, radii, color, anim, shadows, on) | A torch is tuned in one place; "Add light" on any prop is how a prop starts emitting light. Placement is done on the map, so the panel only reports it. |
| The selected prop shows handles: a knob above its top edge turns it, its corners scale it | Turning and sizing happen where the prop is, like moving it. |
| Turning snaps to 15° (90° in snap mode), scaling to 0.25 steps; Shift drags freely | Furniture usually sits square; free values are still one key away. |
| Lights tab drags out a bare light; Props tab drags out library props (with their default light) and imports PNGs | Placing stays deliberate. |
| Prop cards are a grid of 64 px thumbnails with the name below | Props are told apart by their look; tiny chips made them hard to recognize. |
| A prop with variants shows one card with a looks button (count) in its corner; it opens a modal with every look as a large thumbnail. Click picks the look the card places; dragging a look out places it at once | One card per thing keeps the list short, and looks need room to be compared; swatches were too small to tell or hit. |
| The inspector's Sprite section shows the selected prop's look as a button opening the same modal; picking swaps the look (undoable) | Fixing a bed's color after placing it is one click, and position, turn and scale stay. |
| Variants are picked by hand, never at random | Variants so far are colors chosen on purpose; random looks are what tile variants are for. |
| On the map: the selected prop's handles first, then light icons, the selected light's rings, then sprites (topmost layer and object first) | Handles stay usable over anything; a light sitting on a prop stays reachable. |
| S snaps an object's image to the grid: odd sizes to cell centers, even sizes to grid lines | A 2-tile table lands on two cells, a crate on one. |

Prop sprites draw above their layer's tiles and walls, so the light pass lights them. Shadows from props (an occluder part) come later.

