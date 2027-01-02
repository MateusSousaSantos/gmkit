# Play

Approved 2027-01-02. Step 1 of the [build order](#build-order) is built; the rest is the plan. Play is where a prepared map is used at the table. Two types: in person, built first, and online, built later on the same parts (Mateus 2026-12-30, 2027-01-02). It starts from a map in a [session](session.md).

```mermaid
flowchart LR
  GM["GM's window: sees everything, changes everything"] -- commands --> Rust[Rust: the map + what each PC has seen]
  Rust --> F["Player view: strips secrets, adds sight"]
  F -- Tauri events --> Screen["Player screen: one, for the whole table"]
  F -. "later: WebSocket" .-> Online[Each online player's browser]
```

| | In person | Online, later |
|---|---|---|
| Players look at | One projector or TV (Mateus 2026-12-30) | Their own browser |
| Tokens are moved by | The GM | Each player their own, the GM all |
| Sight | All PCs joined, or the ones the GM picks | Their own PC's |
| Changing a light, a door, the weather | GM | GM |

## What the GM sees

The Prepare map, with what players see marked on it.

| On the GM's map | Look |
|---|---|
| In the players' sight now | As it is |
| Seen before, not now | Darker |
| Never seen | Darker and bluish, still readable |
| Player screen's picture | A thin frame: what the projector shows right now. Drag it to move their camera, its corner to zoom |
| Token the players can't see | Faded, with a crossed-out eye |
| Roofs | Faded |
| Points of interest | Their badges, as in Prepare |

**Players' view**, a view button, shows exactly their picture instead, so it can be checked without a projector.

## What the players see

| Part of the map | On the player screen |
|---|---|
| In sight | With its light, weather and effects |
| Seen before | Dimmed, without tokens |
| Never seen | Black |
| Tokens | In sight, not hidden, and in light or within `dark_sight` of a PC |
| Roof | Drawn once the building is seen from outside; cut away over the cells they have seen inside |
| Name under a token | PCs always. NPCs only when the GM turns it on, so "Assassino" is not given away |
| Points, scenes, notes, boards, hidden things, GM-only layers | Never |
| Buttons, cursor, selection | Never |

### Sight

Players discover the map through their tokens' line of sight (Mateus 2026-12-30).

| Decision | Why |
|---|---|
| Stops at what stops light: walls and shut doors. Windows and open doors let it through | The segments that cast shadows (`edges::light_edges`) are reused: what looks open is open. |
| No range. The map's own light does the rest: a dark room in sight is dark | Lamps, time of day and weather already matter; no second system. |
| Props and trees don't stop it | A wardrobe hiding half a room frustrates more than it helps. |
| `dark_sight` per character, 1.5 tiles at first: always dimly visible | A PC in the dark still finds the door. |
| Updates when the token is dropped, along the whole move. A move through a wall counts only where it ends | A drag must not peek behind walls, and a walk down a corridor leaves no black gaps. |
| Kept per PC, not once for the party | Online needs it, and it allows the next line. |
| **Seeing through**: everyone, or the PCs the GM picks | The party splits, and the table watches only Raven in the basement. |

### Player screen

A second window, full screen on the monitor the GM is not using. With one monitor it opens as an ordinary window.

| The GM can | So that |
|---|---|
| **Follow** the party: the camera fits every PC it sees through | Nobody walks off the picture. Moving the frame by hand stops it |
| **Hold**: it keeps the picture it has, until Resume | The GM sets up the next scene unseen. Resume shows all changes at once, with a short fade |
| **Curtain**: black, or a handout picture, with an optional line of text | "Three days later…", breaks, the start of the evening |
| Show a handout over the map | Everyone reads it together. It closes when the GM closes it |
| Turn on the grid, or the list of clues they found | Off at first |

| Decision | Why |
|---|---|
| Going to Edit, Prepare, the session or another map holds the screen by itself | Nobody watches a wall being fixed. The held picture stays alive: rain falls, candles flicker. |
| Another map reaches the players only with **Bring players here**; the chosen PCs then land together where the GM drops them, behind a fade to black | Looking something up on another map must not move the game. |

## Changing the map during play

Everything the GM changes is live unless the screen is on Hold (Mateus 2027-01-02).

```mermaid
flowchart LR
  Drag[Drag the time, a slider] --> Prev[Only the GM sees the preview]
  Prev -- release --> Cmd[EditMap, as in Prepare]
  Look[Click a Look] --> Cmd
  Cmd --> H{On Hold?}
  H -- no --> Fade[Players: fades in over the chosen time]
  H -- yes --> Wait[Shown on Resume]
```

| In Play's Config tab | |
|---|---|
| Time of day, weather, sun and sky colors | As in Prepare |
| Fade (with the player screen) | Now, 3 s (at first), 10 s, 1 min. With 1 min, dusk falls while they talk |
| **Looks** | Saved settings with a name: "Tarde", "Tempestade", "Noite". One click goes to it. Also in Prepare |

Name, seed, noise and where shadows fall stay in Edit and Prepare: they make the map, not the moment.

| Decision | Why |
|---|---|
| Players get the change on release, never the dragging | The sun must not race back and forth on the projector. |
| A Look holds time, colors and weather, and is made in Prepare or Play from what is set now | The evening's moments are prepared before it. |
| Lights are not in a Look; each area in Places has a switch for its lamps, **Lights off** and **Lights on** | The power goes out in one house, not on the map. Carried lights stay as they are, and so do hidden lamps. |
| Changes stay in the session's copy of the map | The gallery map stays clean. |

## GM tools

| Tool | Does |
|---|---|
| Move (no tool) | Drags tokens, through walls too. Shift + click selects several, which move together; arrow keys step one cell, Del takes them off the map. Props can be moved as in Prepare |
| Doors | A click opens or shuts, a drag sets the angle. Selected tokens stay selected |
| Lights | The switch beside the selected lamp, which takes its flame along; an area's switch in Places does all its lamps |
| Hide, show | Eye on a token's row; an ambush appears with one click |
| Reveal, Forget | A brush, or an area's menu: for a floor plan they found, or a room to black out again |
| Ping | Alt + click: a ring on the player screen, "here" |
| Ruler | Distance in tiles, also on the player screen |
| Eye on each clue, tool and handout | Marks it as found. A handout also opens on the player screen, a clue joins their list |
| PV, PD and counters | On the selected PC's card, as on the session board. Its sheet opens from there |
| Board | The session's board in place of the map, without leaving Play |
| Rounds | Next round counts the scene and shows who takes sobrecarga mental, and how much, from the area's ambiente |

| Decision | Why |
|---|---|
| Ctrl+Z undoes tokens, doors, lights and settings. What was seen or shown is taken back with Forget or the eye | Undo must not make the table forget by surprise. |
| The history starts empty when entering and leaving Play | Undo in Edit must not walk a token back. |
| Play saves by itself, half a second after the last change | Nobody presses Ctrl+S in the middle of a scene. |
| Doors and lamps work on locked layers | The lock keeps the map as it was built; opening a door is using it. |
| A new player is added on the session's screen, not here | It gets its ficha there. NPCs can be added in Play. |

## Screen

Play is a third map mode, offered only for a session's maps. Play in the session's Maps tab opens it.

```
Session  Map name | Edit Prepare [Play] | End scene    ● Live  Hold  Curtain  Player screen ▾
┌────┬───────────────────────────┬─────────────────────┐
│move│                           │ [Map] Board         │
│rev.│        ┌─────────┐        │ view toggles        │
│ping│        │ player  │        │ TOKENS: PCs with PV │
│rule│        │ frame   │        │ and PD, NPCs        │
│    │        └─────────┘        │ Seeing through: all │
│    │                           │ Token Places Config │
│    │                           │ Handouts            │
└────┴───────────────────────────┴─────────────────────┘
```

Built: the map, the view toggles, the tokens, and the tabs Token, Places and Config. The rest comes with its step.

| Decision | Why |
|---|---|
| The tokens are always in view, over the tabs | They are what moves. |
| Places holds the areas with their points, and the card of the one that is selected | Point and Scene were two tabs for one list. |
| Point and scene are Prepare's cards, read only; rules and handouts still open | Nothing is rewritten by a stray click. Eyes take the place of + Add in step 4. |

Code: `src/play/`; `live` on the mode gives it its own undo history and autosave ([modes.md](modes.md)).

## Data

```rust
struct Session    { ..., play: Play }
struct Play       { live: Option<SessionMapId>, eyes: Option<Vec<CharacterId>>,  // None = every PC
                    shown: Vec<Thing>, screen: Screen }
struct Screen     { camera: Follow | At(Vec2, f32), grid: bool, clues: bool }    // Hold and Curtain are not saved
enum   Thing      { Clue(SessionMapId, ClueId), Recap(SessionMapId, AreaId), Share(SessionMapId, AreaId),
                    Handout(Option<SessionMapId>, String) }                      // None = the session's own
struct SessionMap { ..., seen: HashMap<CharacterId, SeenCells>, revealed: SeenCells }  // a bit per cell
struct Map        { ..., looks: Vec<Look> }
struct Look       { id: u32, name: String, set: Moment }                         // built
struct Moment     { time, custom_sky, sun, sun_level, ambient, ambient_level, weather }
struct Character  { ..., dark_sight: f32, name_shown: bool }
```

Every check and tool gets its `ClueId` when it is made, instead of when a line is drawn, so a shown clue can be found.

## Ready for online

What is done now so that online adds to it instead of rewriting it:

| Now | Online then adds |
|---|---|
| One Rust function makes the player view from a map and a list of PCs | It is called once per player |
| The player window is its own page (`player.html`) without GM code. It talks through one small interface, `PlayerLink`: messages in, requests and art out | The same page in a browser, with a WebSocket behind `PlayerLink` |
| Messages: a full picture, then map commands, tokens in sight, sight shape, screen | The same messages |
| Resume sends the full picture again | So does reconnecting |
| Sight and seen cells are per PC | Nothing |
| Every change has a fade and comes from Rust | Nothing |
| Secrets are stripped in Rust: hidden objects are sent blank, so list positions stay valid | Cells never seen and lights out of sight are stripped too |

That last line is the one shortcut of the first version: the player window gets the floor of unseen rooms and draws black over it. At the table nobody can look behind that. It also means a door opened in a room they saw before, but don't see now, changes in the dimmed part. Online must send a room's last look instead, in the same function.

What online still needs: the server and joining ([networking.md](networking.md)), players in the session, and checks on moves (own token, not through walls, not on Hold).

## Under the hood

- `lib.rs` sends map events to every window today. They must go to the GM's window only (`emit_to`).
- One map open in Rust stays enough: when the GM opens another, the player screen is on hold and needs nothing.
- `LightPass`, `SunPass` and the art loaders call Rust directly; in the player page they go through `PlayerLink`.
- The player window must be opened from an async command: a synchronous one deadlocks on Windows ([Tauri docs](https://docs.rs/tauri/2.8.5/src/tauri/webview/webview_window.rs.html)).
- "In light", for a token: Rust adds up sky or area base light and the lamps that reach its center. The limit is tuned on real maps.

## Build order

Each step can be used by itself. In-person play is complete after step 3.

1. **GM's side** (built 2027-01-02): Play mode, tokens, doors, lights, Lights off and on, Looks, PV and PD, own history, autosave.
2. **Player screen**: the window, camera frame and Follow, Hold, Curtain, handouts, fades. The whole map shows, except what is hidden.
3. **Sight**: line of sight, seen cells, darkness, roofs, Seeing through, Reveal and Forget, Players' view.
4. **Table tools**: ping, ruler, found clues, the board in Play, rounds.
5. **Online**, with its own document.

## Left for later

Dice rolled in the app, initiative, ambient sound, a party strip with PV and PD on the player screen, real size for miniatures on a flat TV, a PC group split over two maps on screen at once.
