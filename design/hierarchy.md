# Hierarchy: layers, lights and props

Status: decided (Mateus, 2026-12-13), not built. Replaces `Layer.lights` and the planned `Layer.props` with one list of map objects per layer.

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
  sprite: Option<Sprite>,            // { asset: LibraryId }
  light: Option<ObjLight>,           // today's Light minus id/pos/hidden, plus offset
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

A library prop may have a sidecar `props/<name>.json` with a default light (`offset`, radii, color, anim). Dropping the prop copies it onto the object.

| Decision | Why |
|---|---|
| Copied on placement, not linked | Each torch can be tuned or put out on its own; editing the library never changes placed maps. |

## Commands

| Command | Replaces | Note |
|---|---|---|
| `EditObject { layer, old: Option<MapObject>, new: Option<MapObject> }` | `EditLight`, planned `AddProp`/`RemoveProp`/`MoveProp` | Add, change, delete; same shape as today's `EditLight`. Rust assigns the id on add. |
| `ReorderObject { layer, from, to }` | planned `z` edits | Drag in the hierarchy. |
| Move to another layer = `Batch [EditObject delete on A, EditObject add on B]` | — | Keeps the id; one undo step. |

Erasing cells removes objects whose `pos` is on them, as lights do today. Locked layers reject all three.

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
| Drag a row within a layer to reorder, onto another layer to move it | Matches layer reordering (dnd-kit, grip handle only). |
| Click a row = select the object and its layer; same as clicking it on the map | One selection, wherever it starts. |

## Selection and tabs

`selectedLight` in the editor FSM ([editor-state.md](editor-state.md)) becomes `selectedObject`.

| Decision | Why |
|---|---|
| Selecting an object opens Props if it has a sprite, else Lights | The tab follows the thing, as with every other target. |
| Both tabs show the same object inspector: Transform, Sprite, Light (add / remove light) | A torch is tuned in one place; "Add light" on any prop is how a prop starts emitting light. |
| Lights tab still drags out a bare light; Props tab drags out library props (with their default light) | Placing stays deliberate, as today. |

## Follow-up edits once approved

- map-data.md, commands.md: `Layer.props`/`lights` → `objects`, command list.
- lighting.md: model and editor sections point here; light rows become object rows.
- layers.md: "each layer holds tiles and props" → objects.
