# Areas

An area is a named set of cells with its own ambient light and an optional roof. An area can hold rooms, revealed one at a time. Buildings are the main case: map ambient (daylight) stops at their walls, so only lights placed inside light them. The same tool covers other special zones: a dim cellar, magical darkness, a sunlit courtyard at night, a tree canopy.

## Model

```rust
type AreaId = u32;
enum Ambient { Outdoor, Own { color: u32, level: f32 } }  // Outdoor = follows MapSettings
struct Area {
  id: AreaId,
  name: String,
  color: u32,                  // editor overlay color
  ambient: Ambient,            // default Own { black, 0 }
  roof: Option<LibraryId>,     // a terrain atlas from the library
  open: bool,                  // roof not drawn for players
  parent: Option<AreaId>,      // Some = a room of that area
}
struct AreaChunk(Vec<Option<AreaId>>);   // 32×32, like tile chunks
struct Map { ..., areas: Vec<Area>, area_cells: HashMap<ChunkCoord, AreaChunk>, next_area_id: AreaId }
```

| Decision | Why |
|---|---|
| An area is a set of cells | Walls sit on grid edges, so a room is exactly a set of cells, and the brush, rectangle and bucket tools edit it as they edit tiles. |
| Areas live on the Map, not a layer | Ambient is map-wide, and a building is one footprint however many layers draw it. |
| A cell is in at most one area | No priority rules. A courtyard inside a building is cells left out of it. |
| `Ambient::Outdoor` | An outdoor area with a roof is a cover (canopy, awning, bridge): one concept for buildings and covers. |
| Roof is a library terrain, not a layer terrain | Roofs belong to no layer. Dual-grid autotiling over the area's cells gives roof edges that follow its shape. Placeholder color when the atlas has no art. |
| Areas are plain data after creation | Wall edits never change them, so hand edits survive. |

## Rooms

A room is an area with a `parent`. A building's cells are its own cells (a hallway) plus its rooms' cells.

| Decision | Why |
|---|---|
| One level: a room has no rooms, and an area with rooms can't become a room (Rust rejects both) | A house and its rooms is the case; deeper trees add UI weight for nothing. |
| A room uses its building's ambient, roof and color; it only has its own `name` and `open` | Rooms of a house share light and roof. Its own fields are kept but ignored while nested, so un-nesting restores them. |
| Revealing a room = its `open` flag: its cells are cut out of the building's roof | The roof stays one tiling over the building, and its edge wraps around each revealed room. The building's `open` reveals every room. Play mode and fog will read the same flag. |
| Overlay: each room in a shade of its building's color | Rooms stay tellable apart and still read as one building. |
| Deleting a building deletes its rooms, in one undo step | No rooms left without a building. |

```mermaid
flowchart LR
  C[Cell] --> L[Its area: room or building]
  L --> R["Root: parent, or itself"]
  R --> A[Ambient, roof tiles, color]
  L --> O{"Room or root open?"}
  O -- yes --> CUT[No roof on this cell for players; faded in the editor]
  O -- no --> ROOF[Roof]
```

## Commands

```rust
EditArea   { old: Option<Area>, new: Option<Area> }               // add / change / delete, like EditLight
PaintAreas { cells: Vec<(TileCoord, Option<AreaId>, Option<AreaId>)> }  // (pos, old, new)
```

Creating an area by detection is `Batch [EditArea, PaintAreas]`. Deleting one is `EditArea { new: None }`, which Rust expands to `Batch [PaintAreas (clear), EditArea]` so no cell points at a missing area. Each is one undo step. Rust assigns ids on add.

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
| Gaps of up to 2 edges between two wall ends on the same line count as closed | Doorways (no doors yet) would otherwise leak every building. Detection only: light and movement still pass. |
| Blocking-terrain cells are never part of a detected area | Thick walls stay outdoors; the room is the floor inside them. |
| Detect rooms skips cells already in an area and spaces with no tiles | Running it twice adds nothing; the void outside the map is not a room. |
| Detected spaces that touch across a wall become rooms of one new building; a lone space is a plain area | A house with several rooms comes out ready to reveal room by room. Row houses sharing a wall merge; split them by hand. |

## Lighting and roofs

```mermaid
flowchart LR
  A[Map ambient] --> T[Light texture: clear to map ambient]
  T --> F[Fill area cells with their Own ambient]
  F --> L[Lights add on top]
  L --> X[Multiply over map layers]
  X --> R[Roofs: dual-grid sprites, tinted by map ambient]
  R --> G[Editor overlays and gizmos]
```

| Decision | Why |
|---|---|
| Area ambient replaces map ambient before lights add | Inside is dark unless lit; lights still shine out of doorways. The boundary wall sprite ends up half outdoor, half indoor, matching how lights treat walls. |
| Daylight skip only when no area has its own ambient | Outdoor maps still cost nothing. |
| Roofs draw above the light texture, tinted by map ambient only | A roof is outside: dark blue at night, and a lamp inside doesn't shine through it. |
| Roofs block neither light nor movement | They are a cover drawn on top, not walls. |

## Visibility

| View | Roofs |
|---|---|
| Editor | Hidden unless the roof button in the top bar (Shift+R) is on; off by default like the lighting preview. When on, open cells and the room (or building) under the cursor fade to 30%; the closed roof's edge wraps around them. |
| Player | Drawn except over open rooms and open buildings. |
| GM in play mode | Drawn faded. |

Hiding a roof when a token walks in waits for play mode and token vision ([play-mode.md](play-mode.md)).

## Editor

```
Areas  (A)                       [👁]     Area: Tavern                    [x]
 [Detect rooms]                           Name     [Tavern          ]
 ■ Tavern         [🚪] [⚙] [🗑]            Color    ■
   ■ Hall         [🚪] [⚙] [🗑]            Ambient  (•) Own ■ ▬○──── 0%
   ■ Kitchen      [🚪] [⚙] [🗑]                     ( ) Outdoor
 ■ Canopy         [🚪] [⚙] [🗑]
                                          Roof     [Thatch ▾ | none]
                                          [ ] Open (players don't see the roof)
```

| Input | Action |
|---|---|
| Eye button in the Areas panel header | Shows or hides the area overlay: every area's cells in its color (35%), the selected one outlined. On by default while in Areas mode. |
| Click an area row (or A) | Selects it and enters Areas mode: the draw tools now paint that area's cells. |
| Gear on a row, or double-click a row | Opens the area's modal with its options. Esc or the backdrop closes it. A room's modal has only its name and Open, and says light and roof come from its building. |
| Door on a row | Toggles Open: reveals that room (or the whole building). |
| Drag a row onto another row | Makes it a room of that area (of that room's building, if dropped on a room). Dropped on the panel outside the rows: back to the top level. |
| Paint / Rectangle | Adds cells to the selected area. Disabled with no area selected. |
| Bucket | Detects the enclosed space under the cursor and adds it to the selected area, or makes a new area if none is selected. |
| Erase / Rectangle erase / Bucket erase | Removes cells from whatever area holds them (bucket: the clicked area's connected cells). |
| Picker | Selects the area under the cursor. |
| Esc / Delete | Deselect / delete the selected area. |

| Decision | Why |
|---|---|
| Each area gets a distinct color on creation (cycled from a fixed palette), editable in the modal | Areas next to each other are told apart at a glance. |
| Options in a modal, the panel is only the list | Keeps the right panel short; same pattern as Map settings. |
| Painting needs a selected area | Every painted cell has an obvious owner; no hidden "current area". |

The modal's sliders and name preview in the mirror and commit one `EditArea` on release, like map settings. Areas never render in the player view except through their ambient and roof.
