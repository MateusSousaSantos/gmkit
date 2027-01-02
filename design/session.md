# Sessions

Approved 2026-12-30. Built so far: steps 1 to 3 of the [build order](#build-order). A session is where the GM gathers a game: its maps, the players' sheets, its handouts, and a board to run it all from. From there he picks a map and plays it (Mateus 2026-12-30). This document covers the session's own screen; Play comes later and has its own document.

```mermaid
flowchart LR
  Home -- Sessions --> S[Session screen: board + sidebar]
  Gallery[Maps gallery] -- "Add map: copies it" --> S
  S -- Edit, Prepare --> Map[The session's copy of the map]
  S -. "Play, later" .-> Play[Play mode]
  Map -- Back --> S
```

## What it holds

| Thing | Where it comes from |
|---|---|
| Maps | Copied from the gallery |
| Players | Made here, each with a sheet ([sheets.md](sheets.md)), or brought in as a PC token by a map |
| NPCs | Brought in by the maps, or made here. No sheet |
| Handouts | The session's own, plus those of every map |
| Board | Its own, one per session |

| Decision | Why |
|---|---|
| A map is copied, not linked (Mateus 2026-12-30) | The game changes it: doors open, tokens move. The gallery map stays clean for another group. |
| Characters belong to the session; adding a map moves its characters in, standing where they were placed ([tokens.md](tokens.md)) | A player walks from map to map with one sheet. |
| A PC whose name is already in the session is the same PC | Preparing Raven on three maps must not make three Ravens. |
| In a session's map, Prepare's Tokens tab lists the session's characters | One list, whichever screen is open. |
| Map handouts stay in their map; the Handouts tab shows them grouped by map, with the session's own first | Nothing is copied twice. |

## Screen

The board fills the middle. The sidebar has three tabs, with the selected thing's actions right under its row.

| Tab | Has |
|---|---|
| Maps | One row per map; the selected one opens to Play, Prepare and Edit. Its ⋯ has Bring in its board, Rename and Remove. + Add map lists the gallery |
| Characters | Players with PV and PD, then NPCs with the map they stand on. A click on a player opens the sheet, on an NPC its token card |
| Handouts | The tab from Prepare, grouped |

| Decision | Why |
|---|---|
| A screen of its own, not a map mode | Modes work on one open map ([modes.md](modes.md)); a session has many, or none yet. |
| A session's map gets a Back to session button in place of Home | You return to where you came from. |
| Play is shown but disabled until Play exists | Its place is settled now. |
| End scene, in the top bar, empties every scene counter on every sheet | The rules empty Ímpeto and Análise at the end of the scene, and "once per scene" starts over. One click instead of five sheets. |
| Saved by itself after each change; Ctrl+Z works | Nobody presses Ctrl+S in the middle of a game. |
| Undo starts over after adding, renaming or removing a map, and after coming back from one | Those change folders, or the characters from another screen; undoing across them could bring back a map that is gone. |
| A map's handout is renamed or deleted in its Prepare; in the session it opens and goes on the board | It belongs to the map. |

## Board

The [board](board.md) from Prepare, with the same gestures, lines, notes and colors.

| Card | On it | Double-click |
|---|---|---|
| Player | Picture, PV and PD in the official style ([sheets.md](sheets.md#pv-and-pd)), scene counters | Opens the sheet |
| NPC | Picture, name, role | Opens its token card |
| Map | Its picture | Opens it in Prepare |
| Handout | Its picture or name | Opens it |
| Note | Free text | Writes |
| Frame | A titled box; moving it moves what is inside | Renames |
| Area, point, clue | As in Prepare, brought in from a map's board | Opens its map there |

| Decision | Why |
|---|---|
| PV, PD and counters change on the card itself | This is what the GM touches every minute; the sheet stays closed. |
| "Bring in its board" copies a map's cards and lines into a frame with the map's name | The plan made in Prepare is the starting point. The cards still show the live text. |
| Lines can join things from different maps | That is what a session board is for. |
| A player's card is the largest, in the color of the perfil (Mateus 2027-01-02) | It is read across the table, and the color tells the players apart. |
| New players and maps are placed on the board by themselves, clear of other cards; the rest is dragged in | The party and the maps are always wanted there. |
| The canvas is one component for this board and Prepare's, `BoardCanvas` | Same gestures, written once. |

## Home

Maps and Sessions at the top of the left menu switch the gallery. In Sessions, New session takes the place of New map, and a card shows the pictures of its maps.

## Data

```rust
struct Session { name: String, maps: Vec<SessionMap>, characters: Vec<Character>,
                 handouts: Vec<Handout>, board: Board<SessionCardOf> }
struct SessionMap { id: SessionMapId, dir: String }   // dir follows the map's name, id stays
struct Character  { ..., on: Option<SessionMapId>, sheet: Option<Sheet> }   // the rest: tokens.md
```

`SessionCardOf` is the map board's `CardOf` plus `Frame(String)` and `Map(id)`, and cards of areas, points and handouts say which map they are from. A map in a session is saved without characters: they are in `session.ron` only.

```
<maps folder>/sessions/<name>/
  session.ron
  handouts/       # the session's own
  characters/     # pictures
  maps/<map>/     # an ordinary map folder
```

| Decision | Why |
|---|---|
| No map may be named after the `sessions` folder: it gets `_2` | Deleting that map would delete every session. |
| Adding a map copies its whole folder; if a file fails, the half copy is removed | A session never lists a broken map. |
| Removing a map, or a session, moves its folder to the OS trash, after asking | Same as deleting a map in the gallery. |
| A map folder deleted in Explorer just disappears from the session | Same as in the gallery. |

`SessionCommand` is to a session what `Command` is to a map: old and new values, apply and revert.

| Rust command | Does |
|---|---|
| `list_sessions()` | Name, last change and maps of each |
| `open_session(dir)` | Everything the screen shows, with what each map's board needs |
| `apply_session(commands)`, `undo_session()`, `redo_session()` | One undo step, saved at once |
| `import_session_handout`, `import_session_picture`, and their `read_…` | Copy a file in / give it to the view |
| `new_session(name)`, `rename_session(dir, name)`, `delete_session(dir)` | Like the map commands in [home.md](home.md) |
| `add_session_map(dir, map) -> id`, `remove_session_map(dir, id)` | Copy a gallery map in / move the copy to the trash |

Code: `src-tauri/src/session.rs` (data, commands), `sessions.rs` (files), `src/session/`. What the code called `MapSession` is now `OpenMap` ([modes.md](modes.md)).

## Build order

Each step can be used by itself.

1. **Session** (built 2026-12-30): Home, new session, adding maps, opening them and coming back.
2. **Players** (built 2026-12-30): characters in the session, sheets, End scene.
3. **Board** (built 2026-12-30): the session's board and handouts.
4. **Import** of the official PDF sheets.

## Later

Play, sight and the player screen: designed earlier the same day, still valid except for its session board and build order, which this replaces. Also later: updating a map from its original, dice, initiative, online players.
