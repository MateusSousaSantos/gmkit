# Tokens

Built 2026-12-30. In [Prepare](prepare.md) the GM creates the PCs and NPCs, says what each one is, gives them a light, an effect and a description, and places them on the map (Mateus 2026-12-30). A token shows a picture, or a placeholder if it has none.

```mermaid
flowchart LR
  New["+ PC / + NPC"] --> List[Tokens tab]
  List -- drag --> Map[Stands on the map]
  List -- drag --> Board[Card on the board]
  Map -- map added to a session --> Cast[Session's characters]
```

## Data

```rust
struct Map { ..., characters: Vec<Character> }
struct Character {
  id: CharacterId, name: String,
  kind: Pc | Npc,
  role: String,                     // what it is, in a few words: "O dono da casa"
  picture: Option<Picture>,         // None = placeholder
  color: u32,                       // ring and placeholder letter
  size: f32,                        // tiles across: 0.5, 1, 2, 3, 4
  at: Option<Vec2>,                 // None = not placed
  hidden: bool,                     // players don't see it
  description: String,              // what players see
  notes: String,                    // descrição contextual: GM only
  light: Option<ObjLight>,          // the same parts a prop has
  particles: Option<ObjParticles>,
}
struct Picture { file: String, center: Vec2, zoom: f32, border: bool }   // in <map>/characters/
```

| Decision | Why |
|---|---|
| A list of its own, not map objects in a layer | A token must not be locked, hidden or erased with a layer, and it later leaves the map for a session. |
| Light and effect are the types props use | Same fields, same drawing code, same look. |
| A character stands in one place at most; Duplicate makes the second zombie ("Zumbi 2") | One thing to edit per token. |
| The picture is copied into the map's folder | Same as handouts: the map moves as one folder. |

## On the map

| Decision | Why |
|---|---|
| Round picture with a colored ring, name under it | Reads as a person among square props. |
| The border of a picture can be switched off (Mateus 2026-12-30); a transparent image then stands on the floor without a disc behind it. A placeholder always has its border | Some pictures bring their own frame, or are cutouts. |
| Placeholder: the name's first letter in the ring's color | Useful before any art exists; adding a picture later changes nothing else. |
| Drawn over the whole map: light, weather, effects, tree crowns and roofs (Mateus 2026-12-30; at first it was darkened by the light) | The GM must find a token at a glance, also at night and in the rain. |
| Its light and effect are centered on it and move with it | A carried candle. |
| It casts no shadow | A crowd would black out the room. |
| A hidden token is faded, and its light and effect are off | The GM sees what players will see. |
| Snaps to the grid: 1 × 1 and 3 × 3 to cells, 2 × 2 and 4 × 4 to grid corners, ½ to quarter cells. With a token selected, S turns it off | Same key as for props, with its own setting: props start free, tokens snapped. |
| The selected token is on top of the others | It can be dragged out of a pile. |
| Not drawn in Edit | It would cover what is being painted. |

## Screen

A Tokens tab in the right sidebar: the list on top, the selected token's card under it.

| Gesture | Does |
|---|---|
| + PC, + NPC | Adds one and puts the cursor in its name |
| Drag a row onto the map | Places it, or moves it there |
| Click a row, or the token | Selects it; the row also centers the map on it |
| Drag the token | Moves it |
| Click the picture on the card, or drop an image on it | Chooses the picture; then drag and wheel frame it |
| + Add on the card | Light or Effect; a click on its row opens the settings, and the light's rings can be dragged on the map |
| Delete | Takes the token off the map; it stays in the list. The bin on the card deletes it |

| Decision | Why |
|---|---|
| The card is the point card's table: dark header, one row per thing | One look for everything the GM writes. |
| The list says where each token stands, by area | Shows at a glance who is not placed yet. |

On the [board](board.md), a character is one more card: picture, name and role, with lines like any other. "Place all missing" brings them in too.

## In a session

Sessions first had characters only created in the session; this changes it.

| Decision | Why |
|---|---|
| Adding a map moves its copied characters into the session, standing where they were placed | What was prepared is ready to play. |
| A PC whose name is already in the session is the same PC: the session's stays as it is | The party walks from map to map; it must not be doubled. |
| NPCs are always added | Two maps can each have a "Policial". |
| In Play several tokens can be selected and moved as one step | The party walks together ([play.md](play.md)). |
| `Character` is this one plus `dark_sight` and the map it stands on | One type, one card, in Prepare and in Play. |

## Under the hood

| Rust command | Does |
|---|---|
| `EditCharacter { old, new }` | Add, change, place, move or delete; undo like any edit |
| `import_character_picture(path) -> file`, `read_character_picture(name)` | Copy the image into `characters/` (`_2` on a clash) / read it |

`CardOf` gets `Character(CharacterId)`. The tab is in `src/prepare/`, the drawing in `canvas/tokens.ts`, so Play can use it too. Tokens are drawn above the light pass, with canvas 2D textures (the map renderer has no antialiasing); their effects stay in the map, under the light. Names are unlit and keep their size, and are left out on tokens under 24 px.

## Left for later

Perícia tables on an NPC (what questioning it gives), copying a character from another map, top-down figures without the ring.
