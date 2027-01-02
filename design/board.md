# Board

Built 2026-12-30. The second infinite canvas in [Prepare](prepare.md), like Obsidian's Canvas (Mateus 2026-12-30): the GM lays out areas, points of interest, clues, characters and handouts, and draws how one leads to another. It is a plan of the story, not of the space, so a card's place on it means nothing on the map.

```mermaid
flowchart LR
  Prepare --> Map[Map view: where things are]
  Prepare --> Board[Board view: what leads to what]
  Map <-- same selection, list and card --> Board
```

## What is on it

| Card | Shows | Edited in |
|---|---|---|
| Area | A frame in the area's color, with its Recapitular and Compartilhar clues | Scene tab |
| Point of interest | Number, title, summary, and one row per clue: perícia, DT, information; then its tools | Point tab |
| Handout | The picture and name; only the name for audio and PDF | Handouts tab |
| Character ([tokens.md](tokens.md)) | Its token, name and role | Tokens tab |
| Map (Mateus 2026-12-30) | A picture of the whole map with the numbered badges of its points; a click on one selects that point | Map view |
| Note | Free text, for what is on no map: the truth, a phone call, a plan B | On the board |

| Line | Meaning |
|---|---|
| Solid, with an arrow and an optional label | Drawn by the GM: this leads there. Starts or ends at a card or at one clue |
| Dashed gray | Drawn by the app: this handout is linked to that point, tool or area |

## Data

```rust
struct Map { ..., board: Board }
struct Board { cards: Vec<Card>, lines: Vec<Line> }   // cards: draw order
struct Card { id: CardId, pos: (f32, f32), size: Option<(f32, f32)>, of: CardOf }   // size: None = its own; height only for frames
enum CardOf { Area(AreaId), Point(ObjectId), Handout(String), Character(CharacterId), Map, Note(String) }
struct Line { id: LineId, from: End, to: End, label: String }
struct End { card: CardId, clue: Option<Clue> }
enum Clue { Row(ClueId), Recap, Share }   // Row: a Check or Tool, which get an `id: ClueId`
```

| Decision | Why |
|---|---|
| A card points to the thing and copies nothing | One text, edited once; the board is never out of date. |
| A clue is a row of its point's card, not a card | It always belongs to a point. A line can still start at that one row. |
| Checks and tools get an id, given when the first line attaches (0 until then) | A line must stay on its clue when a row above it is removed. |
| Card and line ids are chosen by the view | One undo step can add a card and the line to it. |
| Each area, point, handout and character, and the map, is on the board at most once | A line then has one place to go, and picking in the list has one card to show. |
| Lines never change links, and dashed ones can't be drawn or deleted here | "Found in the chest" and "points to the desk" are different facts about the same letter. |
| Moving a card into another area's frame does not change its area | The board may group by story. The list still files points by area. |
| Removing a card leaves the thing; deleting the thing removes its card and lines in the same undo step | Same rule as unlinking a deleted handout. `Editor::apply` checks for loose ends after every edit, so no command has to know about the board. |
| One board per map, saved in `map.ron`, never sent to players | Everything on it belongs to that map, and it holds every answer. |

## Screen

Map and Board are two buttons at the top of the right sidebar, key B. The rest of the sidebar stays; only the view toggles go, since they are about the map. The settings tab is renamed from Map to Config, as in the editor, so that Map means one thing.

| Gesture | Does |
|---|---|
| Drag a row from the list, the Tokens tab or the Handouts tab onto the board | Places its card |
| Drag Note or Map from the sidebar | Places a note, or the map's picture |
| Click a badge on the map card; double-click the card | Selects that point; goes to the Map view |
| Place all missing | Places everything not on the board yet, in rows: each area's frame with its points in it, handouts beside it |
| Drag a card, or its corner | Moves it, a frame with the cards inside it; or sizes it |
| Drag from a card's edge, or from the end of a clue row | Draws a line. Dropped on empty board, it makes a note there |
| Double-click a line or a note | Writes its label or text |
| Click a card, or pick it in the list | Same selection as on the map; its card opens in the sidebar |
| Drag on empty board, Shift + click | Selects several cards |
| Middle or Space + drag, wheel | Pan and zoom, as on the map |
| Delete | Takes the selected cards and lines off the board |

| Decision | Why |
|---|---|
| A view inside Prepare, not a mode | It shares Prepare's list, tabs and selection; only the middle changes. |
| Its button is in the sidebar, not in the top bar (Mateus 2026-12-30) | The top bar is for the important modes. |
| The map card is a picture, not a live map | A second Pixi scene costs twice the memory, and the real map is one click away. |
| The board starts empty | The GM chooses what matters; one button brings in the rest. |
| Things not on the board say so in the list | Nothing is forgotten by accident. |
| Cards use the point card's table and colors, with square corners | A clue looks the same in both places. |

## Code

Cards are HTML in one panned and zoomed element, with the lines in an SVG under them. Pixi is not used: this is text, which HTML draws sharply at any zoom. The canvas is our own, without a library: the gestures are few and must match the map's. It lives in `src/prepare/board/`, and [sessions](session.md) use the same `BoardCanvas`; Prepare's state has a `board` flag, and the board keeps its own camera.

| Rust command | Does |
|---|---|
| `EditCard { old, new }` | Place, move, size, write or remove a card; removing takes its lines |
| `EditLine { old, new }` | Draw, label or remove a line |

The map card's picture is `MapView.thumbnail()`, taken whenever a map canvas closes and kept in the `OpenMap` (skipped if the canvas closed before its art loaded). Saving from the Board writes that kept picture, since no map view is open to draw a new one.

A gesture on several cards is one `Batch`, so it is one undo step.
