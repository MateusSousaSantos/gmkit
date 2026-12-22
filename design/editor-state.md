# Editor state

What the user is doing in the editor (tool, draw target, open tab, selections) is one state machine in `src/editor/state.ts`: a typed reducer driven by events. Components and shortcuts only send events; behaviour rules from [editor-tools.md](editor-tools.md) live in one place.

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
    Fill --> Free: B / E, mode already matches
  }
  Draw --> None: click selected tool
  None --> Draw: B, E, R, G, or a tool button
  Draw --> Pick: I / picker button
  None --> Pick: I / picker button
  Pick --> Draw: I again (back to last tool), or a pick
  Pick --> None: I again, if no tool before
  None --> Draw: pick a terrain, wall, light, area
```

- B / E on Rectangle or Bucket switches the mode first; pressing again moves to the free brush.
- Choosing a terrain, wall, light or area switches to paint mode: Rectangle and Bucket stay, anything else becomes the free brush.
- Holding Alt picks without leaving the current state.

## Target and tab

Target (tiles, walls, props, lights, effects, areas) is an orthogonal region: W, P, L, F, A, picking, selecting and the tabs set it. The tab is derived on each change (walls open Tiles). Config only changes the tab. Props, Lights and Effects act the same on the map (any object); selecting an object from elsewhere enters Props for a prop, Lights for a bare light, Effects for a bare effect ([hierarchy.md](hierarchy.md)), and inside any of the three the tab stays. Selecting an object keeps no tool if none was selected (no tool moves objects, [editor-tools.md](editor-tools.md)). Entering Areas shows the area overlay.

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

| Key | Effect |
|---|---|
| Esc | Clears the selected object; in Areas also the selected area |
| Delete / Backspace | In Areas, deletes the selected area; else deletes the selected object |
| S | Snap toggle, only while the target is Props, Lights or Effects |
| Shift+L, Shift+R, Shift+G, Shift+F | Lighting preview, roofs, grid, effects (particles and weather) |
| Ctrl+Z, Ctrl+Shift+Z, Ctrl+Y | Undo, redo |
