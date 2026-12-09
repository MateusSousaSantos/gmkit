# Editor tools

The left toolbar holds Paint, Erase, Rectangle, Bucket and the picker. What they act on (tiles, walls, lights, areas) is chosen in the right sidebar.

| Decision | Why |
|---|---|
| Clicking the selected tool's button deselects it ("no tool") | A quick way to stop editing without picking another tool. Shortcut keys still only select. |
| No tool: left drag pans, right button does nothing, Alt + click still picks | Safe for looking around a map; picking a terrain, wall, light or area selects Paint again. |
| The picker button keeps toggling back to the previous tool (or to no tool) | Unchanged behaviour. |
| Right sidebar is a fixed 380 px, not resizable | Wide enough for swatches and layer cards; one less control. |

Eraser behaviour over walls: see [walls.md](walls.md#editing).
