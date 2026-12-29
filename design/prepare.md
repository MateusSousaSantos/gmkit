# Prepare

Built 2026-12-29. The [map mode](modes.md) between editing and play: the map is finished, and the GM writes what players can find on it and sets up the scene.

```mermaid
flowchart LR
  Home -- open map --> Edit
  Edit <-- mode buttons --> Prepare
  Prepare -. later .-> Play[Play: play-mode.md]
```

| Can | Can't |
|---|---|
| Write points of interest, on props or on empty places | Paint tiles, walls, plants, areas |
| Move, turn and scale props; change their look and options; tune or switch off a light or effect they have | Add or delete props, lights and effects |
| Open and shut doors | Add doors and windows |
| Change every map setting (time, light, weather) | |

## Point of interest

Anything on the map with a description. It is one more optional part of a map object ([hierarchy.md](hierarchy.md)), so a prop with a description and a bare spot with one are the same thing.

```rust
struct MapObject { ..., point: Option<Point> }   // title = MapObject.name
struct Point {
  number: u32,             // shown on the map, in the list and on the card
  summary: String,         // what anyone sees, no roll
  skills: Vec<Skill>,      // one colored block of table rows each
  tools: Vec<Tool>,
  notes: String,           // GM background
  area: Option<AreaId>,    // listed under this area by hand; None = the area it stands in
}
struct Skill { name: String, checks: Vec<Check> }   // Percepção
struct Check { dt: Option<u32>, info: String }      // 8, "Os dois braços…"; no DT = found without a roll
struct Tool  { name: String, info: String, files: Vec<String> }   // Medidor EMF, …, ["audio-emf-1.mp3"]
```

| Decision | Why |
|---|---|
| A part of `MapObject`, not a separate list | Moving, deleting, undo and save come for free, and the description follows its prop. |
| A bare point is an object with only this part, put on the topmost layer | "Places" need descriptions too, and it reuses the same gestures. |
| Points ignore the layer lock and layer visibility; the editor's eraser skips bare points | A GM locks a finished map; writing about it must still work, and repainting a floor must not delete text. |
| Players are never sent the `point` part (Rust strips it) | It holds the answers. Play mode will reveal single entries. |
| New points take the next number; typing a number already in use swaps the two | Numbers stay unique without renumbering the GM's notes. |

### Points by area

The list groups points under their [area](areas.md), rooms under their building, like props under their layer (Mateus 2026-12-29). Points in no area come last. The outlines of all areas show on the map.

```mermaid
flowchart LR
  P[Point] --> H{put in an area by hand,<br/>and it still exists?}
  H -- yes --> A[Listed there]
  H -- no --> S{stands in an area?}
  S -- yes --> B[Listed there]
  S -- no --> N[No area]
```

| Decision | Why |
|---|---|
| A point follows the area it stands in, until it is dragged to another one in the list | Most points need no filing, and moving one on the map keeps the list right. |
| Dropped on the area it stands in, or on No area, it follows the map again | One gesture both ways, no extra button. |
| A dummy area (Mateus 2026-12-29) is an ordinary area without cells, added with + Area | Rename, undo and nesting work already. Painting cells for it in Edit makes it a real one. Its square is dashed in both modes. |
| While a dummy area is selected, new points go in it | It has no place on the map to drop them on; same as new props going on the selected layer. |
| Only dummy areas can be deleted here; their points go back to where they stand | A real area also carries light and a roof. |
| `area` is kept when its area is deleted | Undoing the deletion brings the group back whole. |
| Outlines only, no color fill; the eye beside the heading hides them | The map must look as it will be played. |

### Skills

The list of perícias (name and color) is `<maps folder>/skills.json`, shared by all maps. It starts with Percepção (green), Medicina (purple), Inspecionar (yellow) and Ocultismo (pink); the skill menu on a card adds, recolors and removes them.

| Decision | Why |
|---|---|
| One list for all maps | A campaign uses one system; colors keep their meaning from map to map. |
| A card stores the skill's name; the color is looked up, gray if missing | Removing a skill from the list never breaks a card. |
| Tools are free text, suggesting names already used on the map | They have no color, so there is nothing to manage. |

### Files

A tool can hold audio and images (the "ÁUDIO EMF 1" and "HANDOUT 01" of the examples). They are copied to `<map>/handouts/` and shown as links under the tool's text; a click plays or shows them to the GM. Sending them to players comes with play mode.

| Decision | Why |
|---|---|
| Copied into the map's folder | The map keeps working when the original is moved, and moves as one folder. |
| Removing a link leaves the file | Undo can bring the link back. |

## Screen

Same skeleton as the editor: map in the middle, list on top of the right sidebar, tabs under it. No left toolbar, since nothing is painted.

```
Home  Map name  Save | Edit  [Prepare]
┌──────────────────────────┬─────────────────────┐
│                          │ view toggles        │
│      ①                   │ POINTS   (+ drag me)│
│   [prop]                 │  1 Braços           │
│            ③             │  3 Rosto            │
│                          │ [Point] [Map]       │
│                          │  card / map settings│
└──────────────────────────┴─────────────────────┘
```

| Decision | Why |
|---|---|
| The card is edited in place; there is no separate form | One view to write and read. |
| The card is one table (Mateus 2026-12-29): a dark accent header with title, summary and number, then the columns Perícia, DT, Informação. A perícia's cell spans its DT rows, and its color fills them all. Tools (blue) and notes (gray) follow as name and text | Reads like the rulebook's cards, and the colors tell perícias apart at a glance. |
| One + Add button under the table opens a two-item menu, Perícia or Ferramenta (Mateus 2026-12-29). A new perícia row opens the skill list in its name cell; a new tool starts with its name | One place to add, and the table itself stays clean. |
| Hovering a perícia shows + DT on the bottom edge of its DT column (Mateus 2026-12-29); it adds a row to that perícia and puts the cursor in its DT | The button is where the new row will appear, and nothing shifts on hover. |
| The card sits in the sidebar, not in a window | It is long, and must not cover the map. |
| Drag the "Point of interest" card onto a prop to describe it, or onto the map for a bare point. A selected prop without one also shows Add description in the Point tab | One gesture for both cases, same as placing a light. |
| Selecting on the map or in the list is the same selection; picking in the list also centers the map on it | The list finds a point on a big map. |
| Markers: a numbered badge at a bare point, or on a prop's top-right corner; constant size, unlit | Readable at night and zoomed out. The editor shows them too, smaller. |
| A prop's options stay in the window opened from its button, without Add light, Add effect and Delete | Same tool as in the editor, minus what this screen can't do. |
| The camera, undo history and open map carry over between the two screens; no save needed | Going back to fix a wall is one click. |
| Lighting is on and the grid off when it opens | This is the map as it will be played. |
| Card headings use the table's words (Perícia, DT, Informação, Ferramentas) | They match the source material. |
| Hovering a row shows × at its right end; removing a perícia's last DT removes the perícia. Hovering a tool shows + File on its name | Same gesture as + DT: the table stays clean until the pointer is on it. |
| Delete and the eraser never take a prop here; Delete removes a selected bare point | This screen has no way to place the prop again. |
| Text is plain, with line breaks | Enough for the examples; bold and italic can come later. |

## Code

`src/prepare/` holds the screen, the list, the card and a small state of its own (selection, tab, view toggles), plugged into the map shell ([modes.md](modes.md)). Markers are `canvas/points.ts`. `MapCanvas` (with no tool), `ObjectWindow` and `ConfigTab` are shared.

```mermaid
flowchart TD
  Card[Edit a field] -- on blur --> E[EditObject old, new]
  Drop[Drop the point card] --> Hit{prop under it?}
  Hit -- yes --> E
  Hit -- no --> N[EditObject new bare point]
  E -- shown at once --> Rust[Rust: validate, apply, undo] -- map:command --> Views[Map markers, list, card]
  N --> Rust
```

| Rust command | Does |
|---|---|
| `EditObject` (existing) | Everything about points; allowed on a locked layer when only `point` changes or the object is a bare point |
| `skills()` / `set_skills(list)` | Read / write `skills.json`; not in undo |
| `import_handout(path) -> name`, `read_handout(name)` | Copy a file into `handouts/` (`_2` on a clash) / read it |
