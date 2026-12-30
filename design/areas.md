# Areas

An area is a named set of cells under a roof: the sun doesn't reach in except through doorways and holes, and the inside gets its own base light. An area can hold rooms, revealed one at a time. Buildings are the main case; the same tool covers other zones: a dim cellar, magical darkness, a tree canopy, an awning.

## Model

```rust
type AreaId = u32;
enum Ambient { Sky { share: f32 }, Own { color: u32, level: f32 } }  // Sky = that share of the map's sky light
struct Area {
  id: AreaId,
  name: String,
  color: u32,                  // editor overlay color
  ambient: Ambient,            // base light inside; default Sky { 0.25 }
  covered: bool,               // the sun doesn't reach under it; default true
  weather_inside: bool,        // rain, snow and fog still fall inside (weather.md); default false
  roof: Option<LibraryId>,     // a terrain atlas from the library
  open: bool,                  // roof not drawn for players
  parent: Option<AreaId>,      // Some = a room of that area
  scene: Scene,                // investigation scene, GM only (prepare.md)
}
struct AreaChunk(Vec<Option<AreaId>>);   // 32×32, like tile chunks
struct Map { ..., areas: Vec<Area>, area_cells: HashMap<ChunkCoord, AreaChunk>, next_area_id: AreaId }
```

| Decision | Why |
|---|---|
| An area is a set of cells | Walls sit on grid edges, so a room is exactly a set of cells, and the brush, rectangle and bucket tools edit it as they edit tiles. |
| Areas live on the Map, not a layer | Ambient is map-wide, and a building is one footprint however many layers draw it. |
| A cell is in at most one area | No priority rules. A courtyard or skylight inside a building is cells left out of it (erased): a hole. |
| An area may be in several pieces; Split makes each piece its own area (Mateus 2026-12-17) | Erasing never surprises by creating areas; splitting stays a deliberate step. |
| Base light `Sky { share }` by default, `Own` as an option (Mateus 2026-12-17) | Interiors darken with the day by themselves (a cellar is 0 %); magical darkness or a lit tavern still get a fixed color. |
| `covered` on by default, off for zones that only change the base light | A canopy is a covered area; a sunlit courtyard at night is an uncovered one with its own light. |
| Roof is a library terrain, not a layer terrain | Roofs belong to no layer. Dual-grid autotiling over the area's cells gives roof edges that follow its shape. Placeholder color when the atlas has no art. |
| An area may have no cells at all: then it only groups points of interest ([prepare.md](prepare.md#points-by-area)) | One list of places for the GM, drawn on the map or not. |
| Areas are plain data after creation | Wall edits never change them, so hand edits survive. |

### Outline

An area's drawn shape is its cells plus the near half of each thick-wall cell beside them (and the corner quarter between two), on the half-tile grid: exactly where light stops in a thick wall ([lighting.md](lighting.md)). Edge walls already sit on cell sides. The overlay, the base light, a lamp's 30 % fill and the weather mask all use this shape (`canvas/areas.ts` `areaShape`); roofs and the roof's sun shadow still use the cells, but the wall halves inside the shape are in the roof's shadow too.

| Decision | Why |
|---|---|
| The outline follows the light edge, not the cell edge (Mateus 2026-12-21) | What the editor shows is what the light does: the inner face of a thick wall is indoors, lit by the base light and lamps, not by the sky. |
| The outline is solid where light stops (edge wall, thick wall) and dashed across openings: windows, open doors, gaps between walls (Mateus 2026-12-21) | The outline reads like the world: you see at a glance where light and sun get in. |
| Derived when drawn, never stored | Painting or erasing a wall moves the outline at once; the saved cells don't change. |

## Rooms

A room is an area with a `parent`. A building's cells are its own cells (a hallway) plus its rooms' cells.

| Decision | Why |
|---|---|
| One level: a room has no rooms, and an area with rooms can't become a room (Rust rejects both) | A house and its rooms is the case; deeper trees add UI weight for nothing. |
| A room uses its building's ambient, `covered`, roof and color; it only has its own `name` and `open` | Rooms of a house share light and roof. Its own fields are kept but ignored while nested, so un-nesting restores them. |
| Revealing a room = its `open` flag: its cells are cut out of the building's roof | The roof stays one tiling over the building, and its edge wraps around each revealed room. The building's `open` reveals every room. Play mode and fog will read the same flag. |
| Overlay: each room in a shade of its building's color | Rooms stay tellable apart and still read as one building. |
| Deleting a building deletes its rooms, in one undo step | No rooms left without a building. |

```mermaid
flowchart LR
  C[Cell] --> L[Its area: room or building]
  L --> R["Root: parent, or itself"]
  R --> A[Base light, covered, roof tiles, color]
  L --> O{"Room or root open?"}
  O -- yes --> CUT[No roof on this cell, for players and in the editor]
  O -- no --> ROOF[Roof]
```

## Commands

```rust
EditArea   { old: Option<Area>, new: Option<Area> }               // add / change / delete, like EditObject
PaintAreas { cells: Vec<(TileCoord, Option<AreaId>, Option<AreaId>)> }  // (pos, old, new)
```

Creating an area by detection is `Batch [EditArea, PaintAreas]`. Split is `Batch [EditArea (add) + PaintAreas]` per extra piece, built in Rust by `split_area(id)`. Deleting one is `EditArea { new: None }`, which Rust expands to `Batch [PaintAreas (clear), EditArea]` so no cell points at a missing area. Each is one undo step. Rust assigns ids on add.

Detection is two Tauri calls, `detect_area(cell, area)` and `detect_rooms()`, that build and apply those commands in Rust.

## Detection

```mermaid
flowchart LR
  C[Click a cell with the area bucket] --> F[Rust: flood fill over cells]
  F -- "step blocked by: edge wall, sealed doorway, blocking terrain cell" --> F
  F --> E{Left the content bounds?}
  E -- yes --> N[Nothing changes; hint: not enclosed]
  E -- no --> A[Cells join the selected area, or a new one]
  D[Detect rooms button] --> R[Flood from every uncovered floor cell] --> A2[One new area per enclosed space]
```

| Decision | Why |
|---|---|
| On demand only (bucket, Detect rooms) | Live detection would overwrite hand edits every time a wall moves. |
| Runs in Rust, on blocking edges of all layers | Rust owns walls and terrains; same blocking rules as light ([walls.md](walls.md)). |
| Not enclosed = the flood reaches outside the bounding box of all tiles and walls (+1 cell) | Deterministic and cheap on an infinite map. |
| Gaps of up to 2 edges between two wall ends on the same line count as closed | Doorways left without a door would otherwise leak every building. Doors and windows always count as wall. Detection only: light and movement still pass. |
| Blocking-terrain cells are never part of a detected area | Thick walls stay outdoors; the room is the floor inside them. |
| Detect rooms skips cells already in an area and spaces with no tiles | Running it twice adds nothing; the void outside the map is not a room. |
| Detected spaces that touch across a wall become rooms of one new building; a lone space is a plain area | A house with several rooms comes out ready to reveal room by room. Row houses sharing a wall merge; split them by hand. |

## Light

```mermaid
flowchart LR
  S[Sky] --> T[Light texture: clear to sky]
  T --> B["Area cells: base light replaces it (sky × share, or own color)"]
  B --> SU["Sun added where the mask lets it"]
  M[Sun mask] --> SU
  W[Wall shadows] --> M
  R["Covered areas: footprint pushed by the sun offset (roof shadow)"] --> M
  SU --> L[Placed lights add; 30 % fill in their area]
  L --> X[Multiply over map layers] --> RF[Roofs, tinted by sky + sun]
```

A covered area's roof sits at wall height (1 tile). Its shadow is the area's cells pushed away from the sun by the same offset as a wall's shadow ([lighting.md](lighting.md#sun)). Inside, a cell is sunlit only where that shadow misses it, which happens next to a doorway or hole on the sun's side; the walls beside the doorway shadow the rest. So patches of sun fall through doorways and holes, move with the time of day, and the building also shades the ground behind it.

| Decision | Why |
|---|---|
| The roof blocks the sun; it enters only through doorways and holes, as patches along its direction (Mateus 2026-12-17) | Reuses the sun's shadows: no extra settings, and the patches move with the time of day. Replaces the old light shafts. |
| Roof shadow = the area's cells pushed by the sun offset, with a soft outer edge as wide as a wall shadow's penumbra at that length | Exactly where a flat roof at wall height shades the ground, inside and outside; same softness rule as every shadow. |
| Base light replaces the sky on the area's cells, before the sun and lights add | Inside is as dark as its base unless lit; lamps still shine out of doorways. |
| Rooms and holes need nothing special | A hole is cells left out of the area: no roof there, so sun and sky reach in. |
| Roofs draw above the light texture, tinted by sky + sun | A roof is outside: in the sun by day, dark blue at night, and a lamp inside doesn't shine through it. |
| Roofs block neither light nor movement | They are a cover drawn on top; their shadow is their only light effect. |

## Visibility

| View | Roofs |
|---|---|
| Editor | Hidden unless the roof button in the top bar (Shift+R) is on; off by default like the lighting preview. When on, open rooms and buildings show no roof (0%) and the room (or building) under the cursor fades to 30%; the closed roof's edge wraps around them. |
| Player | Drawn except over open rooms and open buildings. |
| GM in play mode | Drawn faded. |

Hiding a roof when a token walks in waits for play mode and token vision ([play-mode.md](play-mode.md)).

## Editor

```
Areas  (A)                       [👁]     Area: Tavern                    [x]   (docked at the map's left edge)
 [Detect rooms]                           Add      [Brush] [Box] [Room]
                                          Remove   [Brush] [Box] [Piece]
                                          Name     [Tavern          ]
 ■ Tavern         [🚪] [⚙] [🗑]            Color    ■
   ■ Hall         [🚪] [⚙] [🗑]            Inside   (•) Sky  ▬○──── 25%
   ■ Kitchen      [🚪] [⚙] [🗑]                     ( ) Own  ■ ▬○──── 0%
 ■ Canopy         [🚪] [⚙] [🗑]            [✓ Covered (blocks the sun)]
                                          Roof     [Thatch ▾ | none]
                                          [ ] Open (players don't see the roof)
                                          [Split into 3 areas]   (only when in pieces)
```

| Input | Action |
|---|---|
| Eye button in the Areas panel header | Shows or hides the area overlay: every area's cells in its color (35%), the selected one outlined. On by default while in Areas mode. |
| Click an area row (or A) | Selects it and enters Areas mode: the draw tools now paint that area's cells. |
| Gear on a row, or double-click a row | Selects the area and opens its panel, docked at the map's top left so the map stays usable. It follows the selection (another row or the picker switches it) and hides when nothing is selected or another tab opens; X closes it, Esc deselects. A room's panel has the cell tools, its name and Open, and says light and roof come from its building. |
| Panel: Brush / Eraser | Paints cells into this area, or erases this area's cells only, one cell at a time; they set the left toolbar's free brush. Rectangle and Bucket stay on the left toolbar. |
| Door on a row | Toggles Open: reveals that room (or the whole building). |
| Drag a row onto another row | Makes it a room of that area (of that room's building, if dropped on a room). Dropped on the panel outside the rows: back to the top level. |
| Paint / Rectangle | Adds cells to the selected area. Disabled with no area selected. |
| Bucket | Detects the enclosed space under the cursor and adds it to the selected area, or makes a new area if none is selected. |
| Erase / Rectangle erase / Bucket erase | Removes cells from the selected area only; with none selected, from whatever area holds them (bucket: the clicked area's connected cells). |
| Picker | Selects the area under the cursor; on empty ground nothing changes. |
| Esc / Delete | Deselect / delete the selected area. |
| Split (area panel) | Shown while the area is in more than one piece (cells touching by edge). Keeps the largest piece, makes each other piece a new area with the same settings and a numbered name, in one undo step. Areas with rooms can't be split (split the rooms instead). |

| Decision | Why |
|---|---|
| Each area gets a distinct color on creation (cycled from a fixed palette), editable in the panel | Areas next to each other are told apart at a glance. |
| Options and cell tools in a panel docked over the map's left edge, not a centered modal (Mateus 2026-12-21) | Cells are edited while the options stay in view; the tools for this area sit next to its settings instead of hiding in the toolbar. |
| Erasing with an area selected leaves other areas alone | Trimming one room never eats into the room next to it. |
| Painting needs a selected area | Every painted cell has an obvious owner; no hidden "current area". |

The panel's sliders and name preview in the mirror and commit one `EditArea` on release, like map settings. Areas never render in the player view except through their ambient and roof.
