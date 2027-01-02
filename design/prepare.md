# Prepare

Built 2026-12-29. The [map mode](modes.md) between editing and play: the map is finished, and the GM writes what players can find on it and sets up the scene. It follows the investigation rules of Ordem Paranormal RPG 2, Playtest Gamma v1.0 (Mateus 2026-12-29).

```mermaid
flowchart LR
  Home -- open map --> Edit
  Edit <-- mode buttons --> Prepare
  Prepare --> Play[Play: play.md]
```

| Can | Can't |
|---|---|
| Write points of interest, on props or on empty places, and the scene they are in; add handouts; add PCs and NPCs and place their [tokens](tokens.md) | Paint tiles, walls, plants, areas |
| Move, turn and scale props; change their look and options; tune or switch off a light or effect they have | Add or delete props, lights and effects |
| Open and shut doors | Add doors and windows |
| Change every map setting (time, light, weather) | |

## Point of interest

Anything on the map with a description. It is one more optional part of a map object ([hierarchy.md](hierarchy.md)), so a prop with a description and a bare spot with one are the same thing.

```rust
struct MapObject { ..., point: Option<Point> }   // title = MapObject.name
struct Point {
  number: u32,             // shown on the map, in the list and on the card
  summary: String,         // descrição básica: read out on the first action here
  access: Vec<Challenge>,  // what stands in the way
  skills: Vec<Skill>,      // quadro de informações: one colored block of table rows each
  tools: Vec<Tool>,
  handouts: Vec<String>,   // files linked to the place itself
  notes: String,           // descrição contextual: GM only
  area: Option<AreaId>,    // listed under this area by hand; None = the area it stands in
}
struct Skill { name: String, checks: Vec<Check> }   // Percepção
struct Check { dt: Option<u32>, info: String }      // 8, "Os dois braços…"; None until filled in
struct Tool  { name: String, info: String, files: Vec<String>, setup: Option<ToolSetup> }   // Medidor EMF, …, ["audio-emf-1.mp3"]
struct Challenge { kind: ChallengeKind, notes: String }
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

The system's 20 perícias, each with its color and attribute, Aptidão once per field (Artes, Atualidades, Burocracia, Exatas, Humanas, Tática). The skill menu on a card groups them by attribute, finds them by typing, recolors them, and adds the GM's own. Colors and own perícias are in `<maps folder>/skills.json`, shared by all maps.

| Decision | Why |
|---|---|
| One list for all maps | A campaign uses one system; colors keep their meaning from map to map. |
| The system's perícias can't be removed, only recolored | They are the rules; the GM's own come and go. |
| An added perícia uses Mente | The book lets the GM invent new Aptidões, and those are Mente. |
| The DT cell's tooltip says which die gets the row without a roll | Investigar compares the DT with the perícia's die, examinar with a roll. |
| A card stores the skill's name; the color is looked up, gray if missing | Removing a skill from the list never breaks a card. |

### Tools

The + Add menu lists the system's tools; any other name can be typed. Most are a text and files. Four have a mechanic with its own fields (`ToolSetup`):

| Tool | Fields |
|---|---|
| Laboratório Portátil | 4 to 6 dice |
| Medidor EMF | The frequency its audio stands for |
| Rádio Modificado | Phrases as word groups in order (`ela ainda / está viva`), and the false groups. The card counts the groups to hand out for each Tecnologia result. |
| Termômetro Diferencial | Colder, same, hotter |

| Decision | Why |
|---|---|
| `setup: None` on one of these four = this point uses the tool in its own way; only the text counts | The rules let a point differ from the tool's mechanic, on purpose. |
| A ? on each row shows the rule, in short | The GM needs it at the table, not while reading the card. |
| Tools share one color | Perícias are what a player picks by; tools are few per point. |

### Access challenges

A point can have obstacles in front of it (desafios de acesso), listed above its perícias. The list of points marks it with a lock.

| Challenge | Fields |
|---|---|
| Fechadura | Destrancar: dice of the code, tries. Arrombar: DT, MP |
| Alcançar | DT; the risky way shows DT +3 |
| Equilibrar-se | Text only |
| Escalar | DT, MP; the fast way shows DT +3 |
| Hackear | Técnico: security level (4 to 7 dice). Social: questions and answers |
| Sustentar | DT |

| Decision | Why |
|---|---|
| Several per point | A safe behind a hard climb. |
| Only what the mission fixes is stored; tries per action, rerolls and damage come from the character | They are rolled in play. |

### Compêndio

One PDF for all maps, copied to `<maps folder>/compendio.pdf` the first time its link is clicked, then opened in the system's PDF reader. The link is on the scene, on Medidor EMF and on Compêndio da Ordem.

## Scene

Each area ([areas.md](areas.md)), drawn or dummy, is also an investigation scene. Selecting an area opens its Scene tab.

```rust
struct Scene {       // Area.scene
  intro: String,     // read out at the start
  mood: Mood,        // Normal, Unpleasant, Disturbing, Abominable: damage of sobrecarga mental per round
  recap: String,     // clue for a good Recapitular (Intuição, DT 10)
  share: String,     // clue for a good Compartilhar (Inspecionar, DT 10)
  handouts: Vec<String>,
}
```

| Decision | Why |
|---|---|
| The scene is part of the area | Points are already grouped by it, and a dummy area covers a scene without space on the map. |
| Every area has one, empty at first | Nothing to switch on; an empty scene costs nothing. |
| Rolling, rounds and damage are left to play mode | Prepare writes, play runs. |
| Never sent to players, like `point` | It holds clues. |

## Handouts

Files the GM can give to players: images, audio, PDFs (Mateus 2026-12-29). The Handouts tab lists them all; each links to any number of areas, points and tools.

```rust
struct Map { ..., handouts: Vec<Handout> }
struct Handout { file: String, name: String }   // file in <map>/handouts/, the key of every link
// links: Scene.handouts, Point.handouts, Tool.files
```

```mermaid
flowchart LR
  Add[Add files, or New from file on a card] --> Copy[Copied to map/handouts/] --> List[Handouts tab]
  List -- "+ Link" --> T[Area, point, selected prop]
  Card["+ Handout on a scene, point, tool or prop"] --> T
```

| Decision | Why |
|---|---|
| Copied into the map's folder | The map keeps working when the original is moved, and moves as one folder. |
| Links hold the file name, which never changes; renaming changes only the name shown | A rename touches one place and undoes cleanly. |
| Linking to a prop without a description makes it a point of interest | A handout is something to find there. |
| Removing a handout unlinks it everywhere in one undo step; the file stays in the folder | Undo brings it back whole. |
| PDFs open in the system's reader; images and audio in the app | No PDF viewer to build. |
| Shown only to the GM for now | Sending to players comes with the player screen ([play.md](play.md)). |

### Rules

Rule texts, tables and the lists of tools and challenges are in `src/prepare/rules.ts`, the perícias in `skills.rs`. Game words and rule texts are in Portuguese, the rest of the app in English.

## Screen

Same skeleton as the editor: map in the middle, list on top of the right sidebar, tabs under it. No left toolbar, since nothing is painted. Board, at the top of the sidebar, swaps the map for the planning board ([board.md](board.md)).

```
Home  Map name  Save | Edit  [Prepare]
┌──────────────────────────┬─────────────────────┐
│                          │ [Map] Board         │
│                          │ view toggles        │
│      ①                   │ POINTS   (+ drag me)│
│   [prop]                 │  1 Braços           │
│            ③             │  3 Rosto            │
│                          │ Point Scene Tokens  │
│                          │ Handouts Config     │
│                          │  card / map settings│
└──────────────────────────┴─────────────────────┘
```

| Decision | Why |
|---|---|
| The card is edited in place; there is no separate form | One view to write and read. |
| The card is one table (Mateus 2026-12-29): a dark accent header with title, summary and number, then the columns Perícia, DT, Informação. A perícia's cell spans its DT rows, and its color fills them all. Access challenges (brown) come before them, tools (blue) and the descrição contextual (gray) after | Reads like the rulebook's cards, and the colors tell perícias apart at a glance. |
| One + Add button under the table opens a menu: Perícia, Ferramenta (Mateus 2026-12-29), Desafio de acesso or Handout. The new row opens its own list in the name cell | One place to add, and the table itself stays clean. |
| Hovering a perícia shows + DT on the bottom edge of its DT column (Mateus 2026-12-29); it adds a row to that perícia and puts the cursor in its DT | The button is where the new row will appear, and nothing shifts on hover. |
| The card sits in the sidebar, not in a window | It is long, and must not cover the map. |
| Drag the "Point of interest" card onto a prop to describe it, or onto the map for a bare point. A selected prop without one also shows Add description in the Point tab | One gesture for both cases, same as placing a light. |
| Selecting on the map or in the list is the same selection; picking in the list also centers the map on it | The list finds a point on a big map. |
| One thing is selected at a time, an area, an object or a token; picking an object always shows its card | Going area, room, prop and back never leaves the wrong tab open. |
| Markers: a numbered badge at a bare point, or on a prop's top-right corner; constant size, unlit | Readable at night and zoomed out. The editor shows them too, smaller. |
| A prop's options stay in the window opened from its button, without Add light, Add effect and Delete | Same tool as in the editor, minus what this screen can't do. |
| The camera, undo history and open map carry over between the two screens; no save needed | Going back to fix a wall is one click. |
| Lighting is on and the grid off when it opens | This is the map as it will be played. |
| Card headings use the table's words (Perícia, DT, Informação, Ferramentas) | They match the source material. |
| Hovering a row shows × at its right end; removing a perícia's last DT removes the perícia. Hovering a tool shows + Handout on its name | Same gesture as + DT: the table stays clean until the pointer is on it. |
| Delete and the eraser never take a prop here; Delete removes a selected bare point, and takes a selected token off the map | This screen has no way to place the prop again. |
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
| `has_compendium()`, `set_compendium(path)`, `open_compendium()` | The PDF shared by all maps |
| `EditHandout` | Add, rename or remove a handout; removing is expanded in Rust to unlink it everywhere |
| `import_handout(path) -> name`, `read_handout(name)`, `open_handout(name)` | Copy a file into `handouts/` (`_2` on a clash) / read it / open a PDF outside |
