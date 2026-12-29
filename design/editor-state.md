# Editor state

What the user is doing in Edit mode ([modes.md](modes.md)) (tool, draw target, open tab, selections) is one state machine in `src/editor/state.ts`: a typed reducer driven by events. Components and shortcuts only send events; behaviour rules from [editor-tools.md](editor-tools.md) live in one place.

| Decision | Why |
|---|---|
| Hand-rolled `useReducer`, no library | The machine is small; a pure function is easy to read and test. |
| Map edits (undo, delete an object) stay outside, in the key handler | The reducer stays pure; it only learns the result as an event. |
| Mirror lookups (an object's layer, does an area exist) are passed in the event | Same reason. |
| The tab follows every target change, not only changes of value | Alt-picking a terrain while in Config now opens Tiles too. |

## Tool

Paint and Erase are the free brush in paint or erase **mode**. Rectangle and Bucket keep the mode, so they paint or erase by it.

```mermaid
stateDiagram-v2
  [*] --> Draw
  state Draw {
    [*] --> Free
    Free --> Rect: R
    Free --> Fill: G
    Rect --> Free: B / E, mode already matches
    Fill --> Free: B / E, mode already matches, or walls to paint
  }
  Draw --> None: click selected tool
  None --> Draw: B, E, R, G, W, T, P, L, F, A, a tool button or a tab
  Draw --> Pick: I / picker button
  None --> Pick: I / picker button
  Pick --> Draw: I again (back to last tool), a pick, B / E (free brush), R, G
  Pick --> None: I again, if no tool before
  None --> Draw: pick a terrain, wall or area, or start dragging a card
```

- B / E on Rectangle or Bucket switches the mode first; pressing again moves to the free brush.
- Choosing a terrain, wall, plant or area, dragging a prop, light or effect card (even if cancelled), W, T, P, L, F, A and every tab but Config switch to paint mode: Rectangle and Bucket stay, anything else becomes the free brush. Selecting an object does too, unless there is no tool.
- Walls have no bucket paint: G does nothing there, and arriving with the Bucket gives the free brush. The bucket still erases walls.
- The playable area has no bucket: an endless map has nothing to stop a fill.
- Plants, doors and windows have only the free brush: R and G do nothing there, and arriving with either gives the free brush.
- Holding Alt shows the picker without leaving the current tool; what it picks follows the rule above.
- A pick that hits nothing changes nothing.
- A detected room is selected and the tool stays. Deleting an area or object also keeps the tool.
- The area panel's cell tools set mode and shape in one step (`drawTool`), e.g. Remove Box = erase + Rectangle ([areas.md](areas.md#editor)).

## Target and tab

Target (tiles, walls, openings, plants, props, lights, effects, areas, barrier) is an orthogonal region: W, D, T, P, L, F, A, M, picking, selecting and the tabs set it. The tab is derived on each change (walls, openings and plants open Tiles). Config only changes the tab. Props, Lights and Effects act the same on the map (any object); selecting an object from elsewhere enters Props for a prop, Lights for a bare light, Effects for a bare effect ([hierarchy.md](hierarchy.md)), and inside any of the three the tab stays. Selecting an object keeps no tool if none was selected (no tool moves objects, [editor-tools.md](editor-tools.md)). Entering Areas shows the area overlay; entering plants with a tree in the mix shows the crowns. Barrier paints the playable area ([fog-barrier.md](fog-barrier.md)): it opens the Areas tab, shows the fog and deselects the area, whose panel would otherwise paint something else. Picking an area while in Config opens Areas.

```mermaid
stateDiagram-v2
  Tiles --> Walls: W, pick a wall
  Walls --> Tiles: pick a terrain
  Tiles --> Props: P, Props tab, select a prop
  Props --> Lights: L, Lights tab, select a light
  Lights --> Areas: A, Areas tab, select an area
  Areas --> Tiles: Tiles tab, pick a terrain
```

(Every target reaches every other the same way; edges trimmed.)

## Selections and keys

`options` says whether the selected object's options window is open ([hierarchy.md](hierarchy.md#selection-and-tabs)). The button beside the object toggles it, and it closes whenever no object is selected, including when undo removes the object.

| Key | Effect |
|---|---|
| Esc | Clears the selected object (closing its options window); in Areas also the selected area |
| Delete / Backspace | In Areas, deletes the selected area; else deletes the selected object |
| X | Moves the hinges of the door under the pointer, while placing doors or with no tool ([openings.md](openings.md#editing)) |
| S | Snap toggle, only while the target is Props, Lights or Effects |
| Shift+L, Shift+R, Shift+G, Shift+F, Shift+M, Shift+T | Lighting preview, roofs, grid, effects (particles and weather), fog barrier, tree crowns |
| Ctrl+S, Ctrl+Z, Ctrl+Shift+Z, Ctrl+Y | Save, undo, redo; in every mode (`modes/useMapKeys.ts`) |

| Decision | Why |
|---|---|
| Holding a tool, target or view key counts once | A repeat would flip toggles, or drop Rectangle for the free brush. |
| Shortcuts are off in text and number fields and dropdowns, on after using a slider or color | Letters belong to the field only where it takes them. |
| A button clicked with the mouse, or a dropdown after a choice, gives focus back | Space pans instead of pressing the button again. The layer grip keeps focus: Space lifts the layer. |
