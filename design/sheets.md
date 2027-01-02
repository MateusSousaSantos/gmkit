# Character sheets

Built 2026-12-30, except importing the PDF and copying from another session. A player's ficha inside a [session](session.md), following the Playtest Gamma sheets and "Criação de personagem" (Mateus 2026-12-30).

It opens in a movable window over the board, like prop options, so two can be open.

## Pages

The layout is the official sheet's. The accents take the color of the perfil: red Executor, blue Analista, green Vigilante, gray while there is none; the background stays the app's (Mateus 2026-12-30). Accents are the header, tags, lines, attribute dice and the picture's frame.

| Page | Left | Center | Right |
|---|---|---|---|
| Ficha | Atributos and perícias, with a die icon each | Name, perfil, vocação, nível; PV and PD; habilidades | The character, in a frame |
| Equipamento e anotações | Items and spaces | | GM's notes |
| História e relações | História, pecado | | 0 to 3 points toward each other player, with a text |

Player's name, concept and idade are at the top of História e relações.

| Decision | Why |
|---|---|
| The picture fills a square frame with four points (Mateus 2026-12-30), not the full height of the page | Any image works, not only a cut-out standing figure. |
| Without a picture, a gray figure to click or drop one on | The page keeps its shape. |
| The token shows the face cut out of the same picture | One image to add; the crop is the token's own ([tokens.md](tokens.md)). The frame starts with a wider cut around the same point. |
| Drag moves the picture in its frame; the wheel or the slider zooms, out until the whole picture is seen. This cut is the ficha's own (Mateus 2026-12-30) | A large picture is rarely right as it comes, and the token wants the face alone. Another picture starts over. |
| An ability is a title on a torn tag with its text under it, no table (Mateus 2026-12-30) | As on the official sheet. Its boxes sit on the tag. |
| In a text, `**bold**`, `{d8}` and `{PD}` become bold, a die and the star | Texts read like the official ones and are still plain text. |
| Choosing a perfil adds its ability: Ímpeto (3 boxes), Análise (4) or Prontidão (2 PD) | It is the one ability the rules file gives in full. The rest are typed. |
| Counter boxes fill when used, and End scene empties them | Ímpeto, Análise and "uma vez por cena" all work this way. |
| "Gastar 4" takes the PD; disabled without enough | Fewer sums at the table. |
| The perícias are the shared list ([prepare.md](prepare.md)); an Aptidão above d4 is shown, the others are under + Aptidão | No six empty Aptidões on each sheet. |
| Carrying limit = the Físico die, lento at double; shown as a row of boxes | It holds for all five sheets in the PDF (d10: 10/20, d8: 8/16, d6: 6/12). |
| Pecado is marked "only those with 3 points" and lists who that is | The rule on the sheet. |
| The app never blocks a value | The GM decides; Heitor's Ímpeto with 5 boxes already breaks the default. |

## Dice

d4 (triangle), d6 (square), d8 (diamond), d10 (wide diamond with cut sides), d12 (ten sides) and d20 (hexagon), with the number inside. A trained perícia has the color it has on the clues; at d4 it is gray. Click an icon to choose another die.

## PV and PD

They keep the look of the official sheet (Mateus 2026-12-30): symbol, label, number in a torn gold box, two staggered rows of diamonds. The player cards on the board use the same drawing, smaller.

| Part | Shows |
|---|---|
| Gold box | What is left now |
| Diamonds | One per point of the maximum: white = left, outline = lost |

| Gesture | Does |
|---|---|
| Click a diamond | Sets the value to it; clicking the last white one takes it off |
| − and +, in place of the label while the mouse is on the row | One point |
| Click the number | Type: 15 sets it, −6 or +4 changes it, 15/30 also sets the maximum |

| Decision | Why |
|---|---|
| The box shows what is left, though the paper prints the maximum there | On paper the diamonds are crossed out by hand; here the number can follow. |
| Font: Skranji (free, OFL), not the sheet's Montecatini Pro | Montecatini is a paid font, and Skranji has the same cut, uneven look. |
| Drawn as SVG by one component, `PoolBar` | Sharp at any board zoom, same on card and sheet. |

## Data

```rust
struct Sheet {
  player: String, concept: String, profile: Option<Profile>, vocation: String, age: String, level: u8,
  attributes: [Die; 3], skills: BTreeMap<String, Die>,      // D4 … D12, D20; missing = d4
  pv: Pool, pd: Pool,                                       // Pool { now, max }
  abilities: Vec<Ability>, items: Vec<Item>,                // Item { name, spaces }
  story: String, sin: String, relations: Vec<Relation>,     // Relation { to: CharacterId, points, text }
  portrait: Option<Crop>,                                   // Crop { file, center, zoom }; None = around the token's face
}
struct Ability { name: String, text: String, counter: Option<Pool>, cost: Option<u8> }
```

Code: `src-tauri/src/sheet.rs`, `src/session/sheet/`.

Name, picture and GM notes are the character's own, so the token and the sheet always agree.

## Making one

| Way | Gives |
|---|---|
| + Player | An empty sheet, all dice at d4 |
| Import PDF | One player per sheet in the file |
| From another session | A copy, for a new adventure with the same agent |

Import reads this PDF's layout only. Text, dice, PV and PD come out of it as text, and the pictures as images. The small symbols inside ability texts (PV, PD, dice drawings) are partly lost, so those texts need a look afterwards, and boxes and costs are set by hand.

## Left for later

Rolling dice from the sheet, filling a sheet from vocação and ocupação, inventory from "Arsenal da Van", players opening their own sheet.
