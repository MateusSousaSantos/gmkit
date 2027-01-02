# Layers panel

The right sidebar's layer list becomes a stack of cards. The top layer is listed first, and you drag a card to reorder.

```
▾ LAYERS
┌──────────────────────────────┐
│ ▾ ⋮⋮ Layer 5          🔓  👁 │  ← selected: one line, like the rest
│     ▣ Torch          3/6  🗑 │  ← props and lights, 28 px rows
│     ▣ Crate              🗑  │
└──────────────────────────────┘
┌ ▸ ⋮⋮ Layer 4 (3)             ┐
┌ ▸ ⋮⋮ Ground                  ┐
[+ Add] [− Remove]  Opacity ━━● 100%   ← selected layer
════════════ drag to resize ════════════
```
## Components

```mermaid
flowchart TD
  App --> LP[LayersPanel: header, collapse, DndContext, Add/Remove]
  LP --> LR[LayerRow × n: sortable card]
  LR --> H[grip handle]
  LR --> N[name / inline rename input]
  LR --> I[lock + eye buttons]
  LP --> O[footer: Add, Remove, selected layer's opacity]
  LP --> SZ[resize handle]
```

| Decision | Why |
|---|---|
| New `src/layers/LayersPanel.tsx` and `LayerRow.tsx`; the edit screen passes `mirror`, `layers`, `layerId` and `setLayerId` | The screen is already long. The panel owns everything about layers. |
| Every card is one line; the selected layer's opacity sits in the footer beside Add/Remove (2026-12-16, Mateus) | Cards stay slim, so the props listed under a layer don't jump down when it is selected and are easier to see and drag. |
| Lock and eye icons show on hover and on the selected card. A hidden or locked layer always shows its icon | Off states must be visible at a glance, or people paint on a layer they can't see. |
| Icons from `lucide-react` | Tree-shaken, about 1 KB per icon. Avoids hand-drawn SVGs in the code. |
| The section header collapses the panel (local state, not saved) | Matches the reference. Costs nothing. |
| The list scrolls in its own box, resized by dragging the bar under it (min 120 px, remembered per machine in `localStorage`); the tabs scroll separately below | A long hierarchy no longer pushes the tabs off screen, and it can be made as tall as the work needs (2026-12-16, Mateus: "make the hierarchy bigger"). |
| Object rows are 28 px with 24 px thumbnails, 13 px text | Bigger targets for selecting and dragging props. |

## Drag to reorder

| Decision | Why |
|---|---|
| `@dnd-kit/core` + `@dnd-kit/sortable` | Uses pointer events. HTML5 drag-and-drop in Tauri's WebView2 conflicts with the window's file-drop handler (`dragDropEnabled`). It also gives keyboard sorting and screen-reader announcements for free. |
| Only the grip handle starts a drag | A click on the card selects it, and the slider and name stay usable. |
| `restrictToVerticalAxis` + `restrictToParentElement` modifiers | A list only moves one way. |
| A drop sends one `ReorderLayer` (already undoable, no Rust change) | The existing command covers it. Undo puts the layer back. |
| No optimistic mirror apply. The panel holds a `pending` order until the next `structure` notify | `ReorderLayer` isn't idempotent: applying it locally and again when `map:command` arrives would move the layer twice. `pending` stops the card snapping back for the few ms the round trip takes. |

The list is shown reversed, so display index `d` maps to vec index `n - 1 - d`:

```mermaid
sequenceDiagram
  participant U as User
  participant P as LayersPanel
  participant R as Rust
  participant M as Mirror
  U->>P: drop card (display old → new)
  P->>P: pending = arrayMove(display, old, new)
  P->>R: apply ReorderLayer{from: n-1-old, to: n-1-new}
  alt accepted
    R-->>M: map:command ReorderLayer
    M-->>P: structure → clear pending
  else rejected
    R-->>P: error → clear pending, show status
  end
```

## Layer properties

| Property | Mechanism | Undoable | Saved | Why |
|---|---|---|---|---|
| name | `EditLayer` command | yes | yes | A real edit, like `EditTerrain`. |
| opacity | `EditLayer`, committed on slider release | yes, one step per drag | yes | Changes what players see, so it's map data. |
| visible | `set_layer_view` (new, not a command) | no | yes | Toggling while working would flood the undo history (see layers.md). |
| locked | `set_layer_view` | no | yes | Editor aid only. New `locked: bool` field on `Layer`, `#[serde(default)]` so old maps load. |

- **`EditLayer { layer, old: LayerProps, new: LayerProps }`** where `LayerProps = { name, opacity }`. `prepare` fills `old`, `inverse` swaps them, and the mirror copies `new` onto the layer. It's one command for both fields, the same shape as `EditTerrain`.
- **`set_layer_view(layer, visible, locked)`** updates the Rust map so Save keeps the values, then emits a `map:layer-view` event the mirror applies. This also fixes a gap: today `mirror.setVisible` never reaches Rust, so Save writes the old value.
- **Opacity live preview.** While the slider moves, `mirror.preview(layer, { opacity })` sets the value locally and notifies the canvas, which already reads `l.opacity`. On `pointerup` or `keyup`, send `EditLayer`, and the command's echo overwrites the preview. If Rust rejects it, the mirror restores the last committed value.

```mermaid
flowchart LR
  S[slider input] --> PV[mirror.preview opacity] --> C[canvas alpha]
  S -- release --> E[apply EditLayer] --> R[Rust] -- map:command --> M[mirror commits]
```

## Lock

- `MapCanvas` reads the active layer's `locked` flag through the brush ref. On a locked layer, `pointerdown` starts no stroke, and the cursor shows `not-allowed`. Panning still works.
- A locked layer can't be painted, removed or dragged (user decision). Rust's `prepare` rejects `PaintCells`, `RemoveLayer` and `ReorderLayer` on a locked layer; the panel disables its grip and the Remove button. Other layers can still move past it. Doors still open and lamps still switch in Play ([play.md](play.md)).

## Rename

Double-click the name, or press F2 on the focused card, to swap it for an input. Enter or blur sends `EditLayer`, and Esc cancels. An empty name is ignored. The global B/E/Ctrl+Z shortcuts already skip inputs.

## Keyboard

| Key (card focused) | Action |
|---|---|
| ↑ / ↓ | Select the previous or next layer |
| Space on the grip, then ↑/↓, then Space | Move the layer (dnd-kit `KeyboardSensor`). Esc cancels. |
| F2 | Rename |
| L / H | Toggle lock / visibility |

Cards are buttons in a `role="listbox"` list, so focus and the selected state are announced.

## Build order

1. Rust: `locked` field, `EditLayer`, `set_layer_view` + event. Add `EditLayer` and `locked` to `types.ts`, and handle both in the mirror.
2. `LayersPanel`/`LayerRow` without drag: cards, expand, eye/lock, opacity preview + commit, rename.
3. dnd-kit reorder with `pending`.
4. Lock in `MapCanvas`, then keyboard.
