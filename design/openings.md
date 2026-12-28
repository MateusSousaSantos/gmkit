# Doors and windows

An **opening** is a door or window that sits in an edge wall ([walls.md](walls.md)). It belongs to the wall: no wall, no opening. Taking the opening out leaves the wall solid; erasing the wall takes the opening with it.

## Model

```rust
struct EdgeWall    { ty: WallTypeId, opening: Option<Opening> }          // edges only, never corners
struct Opening     { ty: OpeningTypeId, hinge_end: bool, outward: bool, open: u8 }   // open: 0 shut … 90 wide
struct OpeningType { id, name, atlas, color, motion: Motion, blocks_light: bool }    // per layer, like wall types
enum   Motion      { Fixed, Swing, Double, Slide }
```

| Motion | Example | Hinges | Opens to a side | `open` |
|---|---|---|---|---|
| Fixed | Window | no | no | always 0 |
| Swing | Wood, metal, glass door | either end | either side | degrees |
| Double | Two half leaves | both ends | either side | degrees, both leaves |
| Slide | Sliding doors | slides toward `hinge_end` | no | share of the way into the wall |

| Decision | Why |
|---|---|
| The opening is a field of the wall piece | "Only in a wall" can't be broken, and undo, save and sync work through `PaintEdges` unchanged. |
| Exactly one tile wide, grid line to grid line (Mateus 2026-12-27) | One opening per wall piece; doors and windows side by side touch. Wider doors would span several pieces; later, if needed. |
| `hinge_end` and `outward` are kept while shut | The door opens again to the same side. |
| Rust clears what a motion doesn't use and clamps `open` | Two doors that look the same are equal. |

## What it blocks

| State | Light | Movement |
|---|---|---|
| Window, shut glass door | passes | blocked |
| Shut solid door | blocked | blocked |
| Any open door (from the first step) | passes the gap; a solid leaf still blocks where it stands | passes |

Sun and placed lights follow the same segments, so sun patches and lamplight fall through windows and doorways into areas ([areas.md](areas.md)). Room detection counts every opening as wall, open or shut.

## Sprites

```
library/openings/openings.json     manifest
library/openings/doors.png         64 px wide: frame | shut leaf, one row per door
library/openings/windows.png       32 px wide: window, one row per window
```

Cells are 32×32, drawn for a horizontal wall whose line is the middle of the cell (y = 16). Vertical walls turn the art 90°.

| Cell | What to draw |
|---|---|
| Frame / window | The full width, x 0 to 32. A window lies on the whole wall, which shows around it and through clear pixels. A door frame replaces the wall. |
| Leaf | Shut, hinges at the left: the full width, centered on y 16. For double doors only the left half, x 0 to 16. The app turns, mirrors and slides it. |

| Manifest field | Meaning |
|---|---|
| `id`, `name`, `file`, `color` | As for terrains ([library.md](library.md#terrain-manifest)). Library id `builtin:openings/<id>`. |
| `row` | Row in the sheet, 0 = top. |
| `motion` | `fixed`, `swing`, `double` or `slide`. |
| `blocks_light` | `false` for glass. |

| Decision | Why |
|---|---|
| One sheet for doors, one for windows, a row per type | Adding a type is one row and one manifest entry. |
| The wall stays whole under a window (Mateus 2026-12-28) | A window sits in the wall; it doesn't replace it. |
| A straight wall is cut off at the grid line where a door starts | Vertex pieces reach past the line and would narrow the door. Where walls meet at an angle the piece stays whole and the door is drawn over it. |
| Draw order: walls, frame and sliding leaf, hinged leaf | Nothing covers part of a door. A sliding leaf is cut where it enters the wall. |
| Shut openings are lit like the wall, open leaves like the floor | Same rule as [lighting.md](lighting.md#shadows): walls are above their own shadow. |

## Editing

The Tiles tab lists doors and windows under Walls; D selects the last one used.

| Action | Result |
|---|---|
| Hover a wall | Previews the edge, the hinges (dot) and the swing (arc) |
| Click a wall | Puts it in, shut: hinged at the end nearer the pointer, opening to the pointer's side |
| Press and drag a door | The leaf follows the pointer in 15° steps, to either side; also while placing |
| Click a door | Opens it wide, or shuts it |
| X over a door | Moves the hinges to the other end; a sliding door slides the other way |
| Click with another type | Swaps the type |
| Drag a window along a wall | Fills the wall with windows |
| Erase or right button | Takes the opening out; the wall closes |
| Picker | Picks the type |

```mermaid
flowchart LR
  P[Press] --> D{Door there?}
  D -- yes, same type --> M{Moved?}
  M -- no --> T[Open / shut]
  M -- yes --> A[Leaf follows pointer]
  D -- other type --> S[Swap] --> M2{Moved?}
  D -- no, but a wall --> N[Place shut] --> M2
  M2 -- yes --> A
  D -- no wall --> X[Message in the top bar]
```

| Decision | Why |
|---|---|
| Doors are turned on the map, not in a panel | The hinge, side and angle are all visible where they are set. |
| With no tool, click and drag work on doors too (props and lights first) | Opening a door is something done while looking around. |
| Repainting a wall keeps its openings | Changing brick to plaster shouldn't brick up the doors. |
| Only the free brush | One opening per wall piece leaves nothing to fill. |

## Later

Players opening doors, locked and secret doors, wider doors, frosted glass.
