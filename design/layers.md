# Layers

| Decision | Why |
|---|---|
| `Vec<Layer>` order is render order (index 0 = bottom) | No separate z field to keep in sync. |
| Reorder, add, remove, rename are commands | Structural changes should be undoable. |
| `visible` and `locked` are view state (saved, not undoable); `name` and `opacity` change through `EditLayer` | Toggling visibility while editing is noise in the undo history; opacity changes what players see. Panel UI in [layers-ui.md](layers-ui.md). |
| A hidden layer casts no shadows but still blocks movement | See [lighting.md](lighting.md#shadows). |
| `gm_only` flag per layer | Secret doors, notes, traps; filtered out of every player view. |
| Each layer holds tiles, walls and objects (props, lights; [hierarchy.md](hierarchy.md)) | One mental model: a layer is a sheet. Objects draw above that layer's tiles. |

Fixed overlays sit above all map layers and are not in the `Vec`: lighting, then fog, then tokens (never darkened, [tokens.md](tokens.md)), then GM UI (selection).

```mermaid
flowchart BT
  L0[Layer 0: tiles → objects in list order] --> L1[Layer 1 ...] --> Ln[Layer n]
  Ln --> Light[Light multiply] --> Fog[Fog of war] --> Grid --> Tok[Tokens] --> UI[Selection / GM UI]
```

## Player filtering

```mermaid
flowchart LR
  Cmd[Command] --> Q{Targets gm_only layer?}
  Q -- yes --> GM[GM views only]
  Q -- no --> All[All views]
```

Toggling `gm_only` sends players a full add/remove of that layer's contents.

## Open questions

- Should the player view respect the GM's `visible` toggles, or only `gm_only`?
