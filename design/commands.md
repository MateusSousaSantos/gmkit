# Commands & Undo

Every change to the map is a `Command`. It is the only way state changes.

```rust
enum Command {
  PaintCells  { layer, cells: Vec<(TileCoord, Option<TerrainId>, Option<TerrainId>)> }, // (pos, old, new)
  PaintEdges  { layer, edges: Vec<EdgeChange> },  // walls and singles, see walls.md
  PaintPlants { layer, grass: Vec<PlantChange<SlotCoord>>, trees: Vec<PlantChange<TileCoord>> },  // plants.md
  AddLayer    { index, layer }, RemoveLayer { index, layer }, ReorderLayer { from, to },
  EditLayer   { layer, old: LayerProps, new: LayerProps },  // name, opacity; layers.md
  EditTerrain { layer, old: Terrain, new: Terrain },        // atlas, variant weights; dual-grid.md
  EditObject  { layer, index, old: Option<MapObject>, new: Option<MapObject> },  // props, lights, points of interest; hierarchy.md, prepare.md
  MoveObject  { from_layer, from, to_layer, to },           // reorder or change layer, hierarchy.md
  EditMap     { old: MapSettings, new: MapSettings },  // map-settings.md
  EditArea    { old: Option<Area>, new: Option<Area> }, PaintAreas { cells },  // areas.md
  PaintPlayArea { cells: Vec<PlayCell> },                   // fog-barrier.md
  EditHandout { old: Option<Handout>, new: Option<Handout> },  // prepare.md
  EditCharacter { old: Option<Character>, new: Option<Character> },  // tokens.md
  EditCard    { old: Option<Card>, new: Option<Card> }, EditLine { old: Option<Line>, new: Option<Line> },  // board.md
  EditLook    { old: Option<Look>, new: Option<Look> },     // play.md
  Batch       { commands: Vec<Command> },   // e.g. erasing cells and the props on them as one step
}
fn apply(&self, map: &mut Map); fn revert(&self, map: &mut Map);
```

| Decision | Why |
|---|---|
| Commands store old and new values | `revert` needs no snapshot; memory stays small. |
| A brush stroke is one `PaintCells` | One undo per stroke matches user intent. Cells accumulate on mouse-move, commit on mouse-up. |
| `Batch` for multi-step actions | Paste, multi-select move, etc. undo as one step. |
| Same type is the network message | No second sync protocol; players replay the commands the GM applies. |

## Edit flow

```mermaid
sequenceDiagram
  participant P as Pixi (editor)
  participant R as Rust core
  participant V as Other views
  P->>P: Show change optimistically
  P->>R: invoke("apply", cmd)
  R->>R: Validate, apply, push undo stack, clear redo
  R-->>P: ack (or reject → Pixi rolls back)
  R-->>V: broadcast cmd (filtered per view)
```

## Undo / redo

```mermaid
flowchart LR
  U[Undo] --> Pop[Pop undo stack] --> Rev[cmd.revert] --> PushR[Push redo stack] --> B[Broadcast inverse]
  Re[Redo] --> PopR[Pop redo stack] --> App[cmd.apply] --> PushU[Push undo stack] --> B2[Broadcast cmd]
```

| Decision | Why |
|---|---|
| Undo is broadcast as the inverse command | Views only ever "apply"; they never need their own history. |
| One history per map, cleared on load | Simple; matches user expectation for a single editor. |
| The history is emptied when Play starts and ends | Undoing a map edit must not walk a token back ([play.md](play.md)). |

## Open questions

- Cap the undo stack (count or bytes)?
- Persist history in the save file?
