# Editor tools

The left toolbar holds Paint, Erase, Rectangle, Bucket and the picker. What they act on (tiles, walls, doors and windows, plants, props, lights, areas) is chosen in the right sidebar.

All of this is driven by one state machine: [editor-state.md](editor-state.md).

| Decision | Why |
|---|---|
| Clicking the selected tool's button deselects it ("no tool") | A quick way to stop editing without picking another tool. Shortcut keys still only select. |
| No tool: left click selects a prop or light and left drag moves it (any tab), right button does nothing, Alt + click still picks; pan with the middle button or Space + drag | Props are the thing most often nudged while looking around; selecting one keeps no tool. Doors open and turn the same way ([openings.md](openings.md#editing)); picking a terrain, wall or area selects Paint again. |
| The picker button keeps toggling back to the previous tool (or to no tool) | Unchanged behaviour. |
| The picker reads the selected layer first; where it has nothing, the topmost visible layer, and selects that layer | Picking what you see works across layers, and painting goes on where it came from. |
| Opening a tab other than Config selects Paint | A new thing to work on starts by painting it, never by erasing it. |
| The bucket fills (and the area bucket erases) only within the view | The map is infinite; the view is a bound the user can see. |
| Right sidebar is a fixed 440 px, not resizable | All six tabs fit beside the scrollbar, so nothing scrolls sideways; one less control. |
| Scrollbars are slim, dark and without arrows; the tabs always keep room for theirs | They match the panels, and content doesn't shift between short and long tabs. |
| Tiles tab swatches (terrains and walls) sit 6 per row, square, stretched to fill the row | Even rows with no ragged gap at the right edge (Mateus chose). |

## Sidebar tabs

The right sidebar is the layers list, then a row of tabs, then the open tab's content.

```
Layers ...                 (not in Config)
[Tiles] [Props] [Lights] [Effects] [Areas] [Config]
<tab content>
```

| Tab | Content | Draw tools act on |
|---|---|---|
| Tiles | Tileset (terrains, variants badges), Plants ([plants.md](plants.md)), Walls, and Doors and windows ([openings.md](openings.md)) | tiles, or walls, openings or plants once one is picked |
| Props | Library props; a placed prop's options open in a window from the map ([hierarchy.md](hierarchy.md#selection-and-tabs)) | props and lights |
| Lights | Light card ([lighting.md](lighting.md)) and the selected light's options | props and lights |
| Effects | Particle effect cards ([particles.md](particles.md)) and the selected effect's options | any object |
| Areas | Areas panel ([areas.md](areas.md)) and the playable area ([fog-barrier.md](fog-barrier.md)) | areas, or the playable area once its Paint button or M is pressed |
| Config | Map settings ([map-settings.md](map-settings.md)) | unchanged |

```mermaid
flowchart LR
  Tab[Click a tab] --> T[Tiles / Props / Lights / Areas: set the draw target]
  Key[W, P, L, F, A, picking on the map] --> Target[Draw target changes] --> Sync[Its tab opens]
  T --> Sync
```

| Decision | Why |
|---|---|
| Tabs are icon plus one-word label, same as the top bar | One button pattern across the editor. |
| The tab and the draw target follow each other | What the tools paint is always the open tab's thing; shortcuts and Alt-picking open the right tab. |
| Layers stay above the tabs, in their own resizable box ([layers-ui.md](layers-ui.md)) | Tiles, walls, lights and props all go on the selected layer; the tabs scroll on their own below. |
| Walls live in the Tiles tab | Walls are painted with the same tools and per layer, like terrains. |
| Config replaces the Settings button and the old settings dialog | Settings sit beside the map, so their effect is visible while editing. |
| Tabs stay mounted when hidden | Scroll and open sections survive switching. |

Eraser behaviour over walls: see [walls.md](walls.md#editing).

## Top bar

Home (saves, then back to the gallery, [home.md](home.md)), map name, Save (Ctrl+S), one button per map mode ([modes.md](modes.md)), then the mode's own items (Edit: blocking edges), split by thin dividers. View toggles (grid, lighting preview, roofs, effects, crowns, fog) sit on top of the sidebar. Map settings are the sidebar's Config tab. Errors show as red text at the right end.

| Decision | Why |
|---|---|
| Every button is a 16 px icon plus a one-word label (Home, Save, Edit, Prepare, Edges); the tooltip adds the shortcut | One pattern; labels keep rarely used buttons readable. |
| View toggles use the shared "on" highlight | A toggle's state is visible without opening anything. |
| Grid is on by default, Shift+G toggles it, not saved | Off is for judging the art or a screenshot; G alone is already the fill tool. |

## Variants

Anything with variants (a terrain's `_variants` sheet, a prop's looks) shows the same **variants badge** in the corner of its swatch or card: a stack icon and the count. It opens the **variants modal** (title, close button, Esc or a click outside closes); the content differs: chances and a preview for terrains, large looks for props. Code: `tabs/Variants.tsx` (`VariantsBadge`, `VariantsDialog`).

| Decision | Why |
|---|---|
| One badge and one modal shell for tiles and props (Mateus, 2026-12-14) | The same idea looks and works the same everywhere. |
| The badge sits on the thing, not in a separate button below | It says which item has variants without selecting it first. |
