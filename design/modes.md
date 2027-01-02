# Map modes

An open map is worked on in **modes**: Edit builds it ([editor-tools.md](editor-tools.md)), Prepare gets it ready for play ([prepare.md](prepare.md)), Play runs a session's map at the table ([play.md](play.md)) (Mateus 2026-12-29). A mode is a screen that plugs into one shared shell, so adding one touches no other mode.

```mermaid
flowchart TD
  Root[Root: which screen] --> Home
  Root --> Shell[MapScreen: mirror, top bar, save, undo keys]
  Shell --> List[MODES list]
  List --> Edit[EditScreen]
  List --> Prepare[PrepareScreen]
  List --> Play[PlayScreen: only for a session]
  Edit & Prepare & Play --> Shared[MapCanvas, ViewToggles, ConfigTab, ObjectWindow]
```

## The shell

`MapScreen` owns what every mode shares and hands it over as an `OpenMap`:

| Part | Shared because |
|---|---|
| `mirror`, connected once per open map | Switching modes reloads nothing; undo history is Rust's, so it runs across modes, except a `live` one. |
| `camera` | The next mode starts looking at the same spot. |
| `picture`: the whole map, taken when a canvas closes | Screens without a map canvas can show and save it ([board.md](board.md)). |
| `states`: each mode's own state, by mode id | A mode comes back as it was left (tool, tab, selection). |
| `run`, `setStatus` | One place for errors. |
| Top bar: Home (or Session, if it was opened from [one](session.md)), name, Save, one button per mode, then the mode's own items | Always in the same place. |
| Ctrl+S, Ctrl+Z, Ctrl+Y | They mean the same everywhere. |

## A mode

```ts
interface MapMode { id, label, icon, title, live?, Screen }   // one entry in src/modes/modes.ts
Screen({ openMap, topBar })                            // fills the grid areas tools, canvas, panels
```

To add one: write its folder (`src/<mode>/`) with a screen and a small reducer, and add its entry to `MODES`.

| Decision | Why |
|---|---|
| Only the current mode is mounted | Two live Pixi scenes would cost twice the memory, and hidden modes would still react to keys. |
| Each mode has its own reducer and shortcuts, kept with `useModeState` | The editor's tool machine stays free of rules for other screens. |
| `resume` in each reducer drops held keys and drags when coming back | They ended while the mode was away. |
| Buttons for all modes in the top bar, not one "next" button | It still works with four modes, and shows where you are. |
| `live` marks a mode used at the table: offered only for a session's maps, its undo history starts and ends empty, and it saves by itself | Undo must not cross between building and playing, and nobody saves by hand mid-scene. |
| What a mode may change is decided by what it offers; Rust accepts any valid command from the GM | One edit pipeline; limits for players come with networking. |

Code: `src/modes/` (MapScreen, modes, openMap, useMapKeys, ViewToggles), `src/editor/`, `src/prepare/`, `src/play/`.
