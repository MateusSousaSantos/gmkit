//! Every map change is a `Command`. See design/commands.md.

use crate::board::{self, Card, Line};
use crate::map::{Ambient, Area, AreaId, ChallengeKind, Character, EdgeCoord, EdgeWall, Handout, Layer, LayerId, Look, MAX_LIGHT_RADIUS, MAX_OPEN, MAX_PARTICLE_RADIUS, Map, MapObject, MapSettings, Motion, OBJECT_SCALE, ObjLight, ObjParticles, Opening, PICTURE_ZOOM, PlantType, PlantTypeId, Side, SlotCoord, TOKEN_SIZES, Terrain, TerrainId, TileCoord, ToolSetup, Weather};
use crate::sheet::Sheet;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::hash::Hash;

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Cell {
    pub pos: TileCoord,
    pub old: Option<TerrainId>,
    pub new: Option<TerrainId>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct EdgeChange {
    pub edge: EdgeCoord,
    pub old: Option<EdgeWall>,
    pub new: Option<EdgeWall>,
}

/// What grows at one place, a grass slot or a tree's cell; type 0 = nothing (design/plants.md).
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct PlantChange<P> {
    pub pos: P,
    pub old: PlantTypeId,
    pub new: PlantTypeId,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct AreaCell {
    pub pos: TileCoord,
    pub old: Option<AreaId>,
    pub new: Option<AreaId>,
}

/// One cell of the playable area (design/fog-barrier.md).
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct PlayCell {
    pub pos: TileCoord,
    pub old: bool,
    pub new: bool,
}

/// Undoable layer properties (visibility and lock are view state, see design/layers-ui.md).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct LayerProps {
    pub name: String,
    pub opacity: f32,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(tag = "type")]
pub enum Command {
    PaintCells { layer: LayerId, cells: Vec<Cell> },
    /// Places, changes or erases edge walls and singles (design/walls.md), and the doors and windows in them (design/openings.md).
    PaintEdges { layer: LayerId, edges: Vec<EdgeChange> },
    /// Paints or erases grass and trees (design/plants.md).
    PaintPlants { layer: LayerId, grass: Vec<PlantChange<SlotCoord>>, trees: Vec<PlantChange<TileCoord>> },
    AddLayer { index: usize, layer: Layer },
    RemoveLayer { index: usize, layer: Layer },
    ReorderLayer { from: usize, to: usize },
    /// Replaces the terrain with `new.id` in a layer (e.g. to assign an atlas).
    EditTerrain { layer: LayerId, old: Terrain, new: Terrain },
    EditLayer { layer: LayerId, old: LayerProps, new: LayerProps },
    /// Replaces the map-wide settings (design/map-settings.md).
    EditMap { old: MapSettings, new: MapSettings },
    /// Adds (`old: None`), changes or removes (`new: None`) a prop or light on a layer (design/hierarchy.md).
    /// `index` is where an added object goes in the layer's list (clamped); Rust fills it in for the
    /// others and assigns an added object's id.
    EditObject { layer: LayerId, index: usize, old: Option<MapObject>, new: Option<MapObject> },
    /// Moves an object within its layer's list or to another layer: removed at `from`, then
    /// inserted at `to` in the list as it is after the removal. Keeps its id.
    MoveObject { from_layer: LayerId, from: usize, to_layer: LayerId, to: usize },
    /// Adds (`old: None`), changes or removes (`new: None`) an area (design/areas.md).
    /// Rust assigns the id of an added area; removing one also clears its cells.
    EditArea { old: Option<Area>, new: Option<Area> },
    /// Moves cells into, out of, or between areas.
    PaintAreas { cells: Vec<AreaCell> },
    /// Adds cells to the playable area or removes them (design/fog-barrier.md).
    PaintPlayArea { cells: Vec<PlayCell> },
    /// Adds (`old: None`), renames or removes (`new: None`) a handout (design/prepare.md, Handouts).
    /// Removing one also unlinks it everywhere; the file stays, so undo brings it back.
    EditHandout { old: Option<Handout>, new: Option<Handout> },
    /// Adds (`old: None`), changes, places, moves or deletes (`new: None`) a PC or NPC (design/tokens.md).
    /// Its picture's file stays, so undo brings it back.
    EditCharacter { old: Option<Character>, new: Option<Character> },
    /// Adds (`old: None`), changes or deletes (`new: None`) a look (design/play.md, Looks).
    EditLook { old: Option<Look>, new: Option<Look> },
    /// Puts a card on the board (`old: None`), changes it or takes it off (`new: None`) (design/board.md).
    EditCard { old: Option<Card>, new: Option<Card> },
    /// Draws, changes or removes a line on the board.
    EditLine { old: Option<Line>, new: Option<Line> },
    /// Several commands as one undo step, applied in order (e.g. erasing cells and the props on them).
    Batch { commands: Vec<Command> },
}

impl Command {
    /// Validates a command from a view and fills in authoritative old state
    /// (old cell values, removed layer contents, old terrain, new layer id).
    /// Returns `None` when the command would change nothing.
    pub fn prepare(self, map: &mut Map) -> Result<Option<Self>, String> {
        let count = map.layers.len();
        let cmd = match self {
            Self::Batch { commands } => {
                // Each part is prepared against the map as the earlier parts leave it, then all are undone.
                let mut prepared = Vec::with_capacity(commands.len());
                let mut result = Ok(());
                for c in commands {
                    match c.prepare(map) {
                        Ok(Some(c)) => {
                            c.apply(map);
                            prepared.push(c);
                        }
                        Ok(None) => {}
                        Err(e) => {
                            result = Err(e);
                            break;
                        }
                    }
                }
                for c in prepared.iter().rev() {
                    c.inverse().apply(map);
                }
                result?;
                match prepared.len() {
                    0 => return Ok(None),
                    1 => prepared.pop().unwrap(),
                    _ => Self::Batch { commands: prepared },
                }
            }
            Self::PaintCells { layer, cells } => {
                let target = map.layer(layer).ok_or("unknown layer")?;
                if target.locked {
                    return Err("layer is locked".into());
                }
                let mut index: HashMap<TileCoord, usize> = HashMap::new();
                let mut merged: Vec<Cell> = Vec::with_capacity(cells.len());
                for Cell { pos, new, .. } in cells {
                    if let Some(id) = new {
                        target.terrain(id).ok_or("unknown terrain")?;
                    }
                    match index.get(&pos) {
                        Some(&i) => merged[i].new = new,
                        None => {
                            index.insert(pos, merged.len());
                            merged.push(Cell { pos, old: target.get(pos), new });
                        }
                    }
                }
                merged.retain(|c| c.old != c.new);
                if merged.is_empty() {
                    return Ok(None);
                }
                Self::PaintCells { layer, cells: merged }
            }
            Self::PaintEdges { layer, edges } => {
                let target = map.layer(layer).ok_or("unknown layer")?;
                let mut index: HashMap<EdgeCoord, usize> = HashMap::new();
                let mut merged: Vec<EdgeChange> = Vec::with_capacity(edges.len());
                for EdgeChange { edge, mut new, .. } in edges {
                    if let Some(w) = &mut new {
                        target.wall_type(w.ty).ok_or("unknown wall type")?;
                        w.opening = w.opening.map(|o| clean_opening(o, edge, target)).transpose()?;
                    }
                    match index.get(&edge) {
                        Some(&i) => merged[i].new = new,
                        None => {
                            index.insert(edge, merged.len());
                            merged.push(EdgeChange { edge, old: target.wall(edge), new });
                        }
                    }
                }
                merged.retain(|e| e.old != e.new);
                if merged.is_empty() {
                    return Ok(None);
                }
                if target.locked && !merged.iter().all(only_turns) {
                    return Err("layer is locked".into());
                }
                Self::PaintEdges { layer, edges: merged }
            }
            Self::PaintPlants { layer, grass, trees } => {
                let target = map.layer(layer).ok_or("unknown layer")?;
                if target.locked {
                    return Err("layer is locked".into());
                }
                let grass = merge_plants(grass, &target.grass_types, |p| target.grass_at(p))?;
                let trees = merge_plants(trees, &target.tree_types, |p| target.tree_at(p))?;
                if grass.is_empty() && trees.is_empty() {
                    return Ok(None);
                }
                Self::PaintPlants { layer, grass, trees }
            }
            Self::AddLayer { index, mut layer } => {
                if index > count {
                    return Err("layer index out of range".into());
                }
                layer.id = map.alloc_layer_id();
                Self::AddLayer { index, layer }
            }
            Self::RemoveLayer { index, layer } => match map.layers.get(index) {
                Some(l) if l.locked => return Err("layer is locked".into()),
                Some(l) if l.id == layer.id && count > 1 => Self::RemoveLayer { index, layer: l.clone() },
                Some(_) if count == 1 => return Err("cannot remove the last layer".into()),
                _ => return Err("layer not found at index".into()),
            },
            Self::ReorderLayer { from, to } => {
                if from >= count || to >= count {
                    return Err("layer index out of range".into());
                }
                if from == to {
                    return Ok(None);
                }
                if map.layers[from].locked {
                    return Err("layer is locked".into());
                }
                Self::ReorderLayer { from, to }
            }
            Self::EditTerrain { layer, new, .. } => {
                if let Some(w) = &new.variant_weights {
                    if w.iter().all(|&w| w == 0) {
                        return Err("at least one variant needs a chance above 0".into());
                    }
                }
                let old = map.layer(layer).ok_or("unknown layer")?.terrain(new.id).ok_or("unknown terrain")?.clone();
                if old == new {
                    return Ok(None);
                }
                Self::EditTerrain { layer, old, new }
            }
            Self::EditLayer { layer, new, .. } => {
                let l = map.layer(layer).ok_or("unknown layer")?;
                let new = LayerProps {
                    name: new.name.trim().to_owned(),
                    opacity: new.opacity.clamp(0.0, 1.0),
                };
                if new.name.is_empty() {
                    return Err("layer name is empty".into());
                }
                let old = LayerProps { name: l.name.clone(), opacity: l.opacity };
                if old == new {
                    return Ok(None);
                }
                Self::EditLayer { layer, old, new }
            }
            Self::EditMap { mut new, .. } => {
                new.name = new.name.trim().to_owned();
                if new.name.is_empty() {
                    return Err("map name is empty".into());
                }
                new.variation = new.variation.clamp(0.0, 1.0);
                new.ambient &= 0xffffff;
                new.ambient_level = new.ambient_level.clamp(0.0, 1.0);
                new.time = new.time.clamp(0.0, 24.0);
                new.north = new.north.rem_euclid(360.0);
                new.sun &= 0xffffff;
                new.barrier_color &= 0xffffff;
                new.sun_level = new.sun_level.clamp(0.0, 1.0);
                clean_weather(&mut new.weather)?;
                if map.settings == new {
                    return Ok(None);
                }
                Self::EditMap { old: map.settings.clone(), new }
            }
            Self::EditObject { layer, index, old, new } => {
                let target = map.layer(layer).ok_or("unknown layer")?;
                let mut new = new.map(clean_object).transpose()?;
                let current = old.as_ref().and_then(|o| target.object_index(o.id)).map(|i| &target.objects[i]);
                if target.locked && !only_uses(current, new.as_ref()) {
                    return Err("layer is locked".into());
                }
                if let Some(p) = new.as_mut().and_then(|o| o.point.as_mut()).filter(|p| p.number == 0) {
                    p.number = map.next_point_number();
                }
                match (old, new) {
                    (None, None) => return Ok(None),
                    (None, Some(mut o)) => {
                        let index = index.min(target.objects.len());
                        o.id = map.alloc_object_id();
                        Self::EditObject { layer, index, old: None, new: Some(o) }
                    }
                    (Some(o), new) => {
                        if new.as_ref().is_some_and(|n| n.id != o.id) {
                            return Err("object id changed".into());
                        }
                        let index = target.object_index(o.id).ok_or("unknown object")?;
                        let old = target.objects[index].clone();
                        if new.as_ref() == Some(&old) {
                            return Ok(None);
                        }
                        Self::EditObject { layer, index, old: Some(old), new }
                    }
                }
            }
            Self::MoveObject { from_layer, from, to_layer, to } => {
                let (src, dst) = (map.layer(from_layer).ok_or("unknown layer")?, map.layer(to_layer).ok_or("unknown layer")?);
                if src.locked || dst.locked {
                    return Err("layer is locked".into());
                }
                if from >= src.objects.len() {
                    return Err("object index out of range".into());
                }
                // After the removal the target list is one shorter if it is the same list.
                let room = dst.objects.len() - usize::from(from_layer == to_layer);
                if to > room {
                    return Err("object index out of range".into());
                }
                if from_layer == to_layer && from == to {
                    return Ok(None);
                }
                Self::MoveObject { from_layer, from, to_layer, to }
            }
            Self::EditArea { old, new } => {
                let new = match new {
                    Some(mut a) => {
                        a.name = a.name.trim().to_owned();
                        if a.name.is_empty() {
                            return Err("area name is empty".into());
                        }
                        a.color &= 0xffffff;
                        if a.scene.handouts.iter().any(|f| !crate::maps::plain_file_name(f)) {
                            return Err("scene has a bad file name".into());
                        }
                        if let Some(p) = a.parent {
                            let parent = map.area(p).ok_or("unknown parent area")?;
                            if p == a.id || parent.parent.is_some() {
                                return Err("rooms can't have rooms".into());
                            }
                            if old.as_ref().is_some_and(|o| map.rooms_of(o.id).next().is_some()) {
                                return Err("an area with rooms can't become a room".into());
                            }
                        }
                        let unit = |v: &mut f32| *v = if v.is_finite() { v.clamp(0.0, 1.0) } else { 0.0 };
                        match &mut a.ambient {
                            Ambient::Own { color, level } => {
                                *color &= 0xffffff;
                                unit(level);
                            }
                            Ambient::Sky { share } => unit(share),
                        }
                        Some(a)
                    }
                    None => None,
                };
                match (old, new) {
                    (None, None) => return Ok(None),
                    (None, Some(mut a)) => {
                        a.id = map.alloc_area_id();
                        Self::EditArea { old: None, new: Some(a) }
                    }
                    (Some(o), Some(n)) => {
                        if n.id != o.id {
                            return Err("area id changed".into());
                        }
                        let old = map.area(o.id).ok_or("unknown area")?.clone();
                        if old == n {
                            return Ok(None);
                        }
                        Self::EditArea { old: Some(old), new: Some(n) }
                    }
                    (Some(o), None) => {
                        // Its rooms go with it, and every cell is cleared first so none points at a missing area.
                        let old = map.area(o.id).ok_or("unknown area")?.clone();
                        let gone: Vec<Area> = map.rooms_of(old.id).cloned().chain([old]).collect();
                        let cells: Vec<AreaCell> = gone
                            .iter()
                            .flat_map(|a| map.area_cells_of(a.id).into_iter().map(|pos| AreaCell { pos, old: Some(a.id), new: None }))
                            .collect();
                        let mut commands: Vec<Self> = gone.into_iter().map(|a| Self::EditArea { old: Some(a), new: None }).collect();
                        if !cells.is_empty() {
                            commands.insert(0, Self::PaintAreas { cells });
                        }
                        match commands.len() {
                            1 => commands.pop().unwrap(),
                            _ => Self::Batch { commands },
                        }
                    }
                }
            }
            Self::PaintAreas { cells } => {
                let mut index: HashMap<TileCoord, usize> = HashMap::new();
                let mut merged: Vec<AreaCell> = Vec::with_capacity(cells.len());
                for AreaCell { pos, new, .. } in cells {
                    if let Some(id) = new {
                        map.area(id).ok_or("unknown area")?;
                    }
                    match index.get(&pos) {
                        Some(&i) => merged[i].new = new,
                        None => {
                            index.insert(pos, merged.len());
                            merged.push(AreaCell { pos, old: map.area_at(pos), new });
                        }
                    }
                }
                merged.retain(|c| c.old != c.new);
                if merged.is_empty() {
                    return Ok(None);
                }
                Self::PaintAreas { cells: merged }
            }
            Self::PaintPlayArea { cells } => {
                let mut index: HashMap<TileCoord, usize> = HashMap::new();
                let mut merged: Vec<PlayCell> = Vec::with_capacity(cells.len());
                for PlayCell { pos, new, .. } in cells {
                    match index.get(&pos) {
                        Some(&i) => merged[i].new = new,
                        None => {
                            index.insert(pos, merged.len());
                            merged.push(PlayCell { pos, old: map.playable(pos), new });
                        }
                    }
                }
                merged.retain(|c| c.old != c.new);
                if merged.is_empty() {
                    return Ok(None);
                }
                Self::PaintPlayArea { cells: merged }
            }
            Self::EditHandout { old, new } => {
                let Some(file) = new.as_ref().or(old.as_ref()).map(|h| h.file.clone()) else { return Ok(None) };
                let current = map.handouts.iter().find(|h| h.file == file).cloned();
                match new {
                    Some(mut n) => {
                        n.name = n.name.trim().to_owned();
                        if n.name.is_empty() || !crate::maps::plain_file_name(&n.file) {
                            return Err("a handout needs a name and a file".into());
                        }
                        // The same file added again keeps the name it has.
                        if current.as_ref() == Some(&n) || (old.is_none() && current.is_some()) {
                            return Ok(None);
                        }
                        Self::EditHandout { old: current, new: Some(n) }
                    }
                    None => {
                        let mut commands = unlink_handout(map, &file);
                        commands.extend(current.map(|h| Self::EditHandout { old: Some(h), new: None }));
                        match commands.len() {
                            0 => return Ok(None),
                            1 => commands.pop().unwrap(),
                            _ => Self::Batch { commands },
                        }
                    }
                }
            }
            Self::EditCharacter { old, new } => {
                let new = new.map(clean_character).transpose()?;
                let old = swap_by_id(old, new.as_ref(), |c| c.id, |id| map.character(id))?;
                if old == new {
                    return Ok(None);
                }
                Self::EditCharacter { old, new }
            }
            Self::EditLook { old, new } => {
                let new = new.map(clean_look).transpose()?;
                let old = swap_by_id(old, new.as_ref(), |l| l.id, |id| map.looks.iter().find(|l| l.id == id))?;
                if old == new {
                    return Ok(None);
                }
                Self::EditLook { old, new }
            }
            Self::EditCard { old, new } => {
                let new = new.map(|c| board::clean_card(map, c)).transpose()?;
                let old = swap_by_id(old, new.as_ref(), |c| c.id, |id| map.board.card(id))?;
                if old == new {
                    return Ok(None);
                }
                Self::EditCard { old, new }
            }
            Self::EditLine { old, new } => {
                let new = new.map(|l| board::clean_line(map, l)).transpose()?;
                let old = swap_by_id(old, new.as_ref(), |l| l.id, |id| map.board.line(id))?;
                if old == new {
                    return Ok(None);
                }
                Self::EditLine { old, new }
            }
        };
        Ok(Some(cmd))
    }

    /// Applies a prepared command. Infallible: `prepare` already validated it.
    pub fn apply(&self, map: &mut Map) {
        match self {
            Self::Batch { commands } => commands.iter().for_each(|c| c.apply(map)),
            Self::PaintCells { layer, cells } => {
                let layer = map.layer_mut(*layer).expect("prepared command");
                for c in cells {
                    layer.set(c.pos, c.new);
                }
            }
            Self::PaintEdges { layer, edges } => {
                let layer = map.layer_mut(*layer).expect("prepared command");
                for e in edges {
                    layer.set_wall(e.edge, e.new);
                }
            }
            Self::PaintPlants { layer, grass, trees } => {
                let layer = map.layer_mut(*layer).expect("prepared command");
                for g in grass {
                    layer.set_grass(g.pos, g.new);
                }
                for t in trees {
                    layer.set_tree(t.pos, t.new);
                }
            }
            Self::AddLayer { index, layer } => map.layers.insert(*index, layer.clone()),
            Self::RemoveLayer { index, .. } => {
                map.layers.remove(*index);
            }
            Self::ReorderLayer { from, to } => {
                let layer = map.layers.remove(*from);
                map.layers.insert(*to, layer);
            }
            Self::EditTerrain { layer, new, .. } => {
                let layer = map.layer_mut(*layer).expect("prepared command");
                let slot = layer.terrains.iter_mut().find(|t| t.id == new.id).expect("prepared command");
                *slot = new.clone();
            }
            Self::EditLayer { layer, new, .. } => {
                let layer = map.layer_mut(*layer).expect("prepared command");
                layer.name = new.name.clone();
                layer.opacity = new.opacity;
            }
            Self::EditMap { new, .. } => map.settings = new.clone(),
            Self::EditObject { layer, index, old, new } => {
                let objects = &mut map.layer_mut(*layer).expect("prepared command").objects;
                match (old, new) {
                    (None, Some(n)) => objects.insert(*index, n.clone()),
                    (Some(_), Some(n)) => objects[*index] = n.clone(),
                    (Some(_), None) => {
                        objects.remove(*index);
                    }
                    (None, None) => {}
                }
            }
            Self::MoveObject { from_layer, from, to_layer, to } => {
                let object = map.layer_mut(*from_layer).expect("prepared command").objects.remove(*from);
                map.layer_mut(*to_layer).expect("prepared command").objects.insert(*to, object);
            }
            Self::EditArea { old, new } => match (old, new) {
                (_, Some(n)) => match map.areas.iter_mut().find(|a| a.id == n.id) {
                    Some(slot) => *slot = n.clone(),
                    None => map.areas.push(n.clone()),
                },
                (Some(o), None) => map.areas.retain(|a| a.id != o.id),
                (None, None) => {}
            },
            Self::PaintAreas { cells } => {
                for c in cells {
                    map.set_area_at(c.pos, c.new);
                }
            }
            Self::PaintPlayArea { cells } => {
                for c in cells {
                    map.set_playable(c.pos, c.new);
                }
            }
            Self::EditHandout { old, new } => match (old, new) {
                (_, Some(n)) => match map.handouts.iter_mut().find(|h| h.file == n.file) {
                    Some(h) => *h = n.clone(),
                    None => map.handouts.push(n.clone()),
                },
                (Some(o), None) => map.handouts.retain(|h| h.file != o.file),
                (None, None) => {}
            },
            Self::EditCharacter { old, new } => put(&mut map.characters, old, new, |c| c.id),
            Self::EditLook { old, new } => put(&mut map.looks, old, new, |l| l.id),
            Self::EditCard { old, new } => put(&mut map.board.cards, old, new, |c| c.id),
            Self::EditLine { old, new } => put(&mut map.board.lines, old, new, |l| l.id),
        }
    }

    /// The command that undoes this one. Undo is applying the inverse.
    pub fn inverse(&self) -> Self {
        match self.clone() {
            Self::Batch { commands } => Self::Batch { commands: commands.iter().rev().map(Self::inverse).collect() },
            Self::PaintCells { layer, cells } => Self::PaintCells {
                layer,
                cells: cells.into_iter().map(|c| Cell { pos: c.pos, old: c.new, new: c.old }).collect(),
            },
            Self::PaintEdges { layer, edges } => Self::PaintEdges {
                layer,
                edges: edges.into_iter().map(|e| EdgeChange { edge: e.edge, old: e.new, new: e.old }).collect(),
            },
            Self::PaintPlants { layer, grass, trees } => Self::PaintPlants { layer, grass: swap_plants(grass), trees: swap_plants(trees) },
            Self::AddLayer { index, layer } => Self::RemoveLayer { index, layer },
            Self::RemoveLayer { index, layer } => Self::AddLayer { index, layer },
            Self::ReorderLayer { from, to } => Self::ReorderLayer { from: to, to: from },
            Self::EditTerrain { layer, old, new } => Self::EditTerrain { layer, old: new, new: old },
            Self::EditLayer { layer, old, new } => Self::EditLayer { layer, old: new, new: old },
            Self::EditMap { old, new } => Self::EditMap { old: new, new: old },
            Self::EditObject { layer, index, old, new } => Self::EditObject { layer, index, old: new, new: old },
            Self::MoveObject { from_layer, from, to_layer, to } => Self::MoveObject { from_layer: to_layer, from: to, to_layer: from_layer, to: from },
            Self::EditArea { old, new } => Self::EditArea { old: new, new: old },
            Self::PaintAreas { cells } => Self::PaintAreas {
                cells: cells.into_iter().map(|c| AreaCell { pos: c.pos, old: c.new, new: c.old }).collect(),
            },
            Self::EditHandout { old, new } => Self::EditHandout { old: new, new: old },
            Self::EditCharacter { old, new } => Self::EditCharacter { old: new, new: old },
            Self::EditLook { old, new } => Self::EditLook { old: new, new: old },
            Self::EditCard { old, new } => Self::EditCard { old: new, new: old },
            Self::EditLine { old, new } => Self::EditLine { old: new, new: old },
            Self::PaintPlayArea { cells } => Self::PaintPlayArea {
                cells: cells.into_iter().map(|c| PlayCell { pos: c.pos, old: c.new, new: c.old }).collect(),
            },
        }
    }
}

/// What is on the board, or in the list of characters, now for an edit from a view: an added item needs a free id, a changed one must exist and keep its id.
pub fn swap_by_id<'a, T: Clone + 'a>(old: Option<T>, new: Option<&T>, id: impl Fn(&T) -> u32, get: impl Fn(u32) -> Option<&'a T>) -> Result<Option<T>, String> {
    match (old.as_ref().map(&id), new.map(&id)) {
        (None, Some(n)) if n == 0 || get(n).is_some() => Err("that id is taken".into()),
        (None, _) => Ok(None),
        (Some(o), Some(n)) if o != n => Err("id changed".into()),
        (Some(o), _) => get(o).cloned().map(Some).ok_or_else(|| "it is not there any more".into()),
    }
}

pub fn put<T: Clone>(list: &mut Vec<T>, old: &Option<T>, new: &Option<T>, id: impl Fn(&T) -> u32) {
    match (old, new) {
        (_, Some(n)) => match list.iter_mut().find(|t| id(t) == id(n)) {
            Some(slot) => *slot = n.clone(),
            None => list.push(n.clone()),
        },
        (Some(o), None) => list.retain(|t| id(t) != id(o)),
        (None, None) => {}
    }
}

/// Checks a door or window from a view and clears what its type doesn't use (design/openings.md).
fn clean_opening(o: Opening, edge: EdgeCoord, layer: &Layer) -> Result<Opening, String> {
    if edge.side == Side::Corner {
        return Err("doors and windows only fit in a wall between two corners".into());
    }
    let (hinged, turns, opens) = match layer.opening_type(o.ty).ok_or("unknown door or window type")?.motion {
        Motion::Fixed => (false, false, false),
        Motion::Swing => (true, true, true),
        Motion::Double => (false, true, true),
        Motion::Slide => (true, false, true),
    };
    Ok(Opening { ty: o.ty, hinge_end: hinged && o.hinge_end, outward: turns && o.outward, open: if opens { o.open.min(MAX_OPEN) } else { 0 } })
}

fn clean_weather(w: &mut Weather) -> Result<(), String> {
    if ![w.amount, w.fog, w.wind, w.wind_dir].iter().all(|v| v.is_finite()) {
        return Err("weather has a bad value".into());
    }
    w.amount = w.amount.clamp(0.0, 1.0);
    w.fog = w.fog.clamp(0.0, 1.0);
    w.wind = w.wind.clamp(0.0, 1.0);
    w.wind_dir = w.wind_dir.rem_euclid(360.0);
    Ok(())
}

fn clean_look(mut l: Look) -> Result<Look, String> {
    l.name = l.name.trim().to_owned();
    if l.name.is_empty() {
        return Err("a look needs a name".into());
    }
    let m = &mut l.set;
    if ![m.time, m.sun_level, m.ambient_level].iter().all(|v| v.is_finite()) {
        return Err("look has a bad value".into());
    }
    m.time = m.time.clamp(0.0, 24.0);
    m.sun &= 0xffffff;
    m.sun_level = m.sun_level.clamp(0.0, 1.0);
    m.ambient &= 0xffffff;
    m.ambient_level = m.ambient_level.clamp(0.0, 1.0);
    clean_weather(&mut m.weather)?;
    Ok(l)
}

fn clean_light(l: &mut ObjLight) -> Result<(), String> {
    if ![l.offset.0, l.offset.1, l.bright, l.dim, l.intensity].iter().all(|v| v.is_finite()) {
        return Err("light has a bad offset or radius".into());
    }
    l.dim = l.dim.clamp(0.0, MAX_LIGHT_RADIUS);
    l.bright = l.bright.clamp(0.0, l.dim);
    l.intensity = l.intensity.clamp(0.0, 1.0);
    l.color &= 0xffffff;
    Ok(())
}

fn clean_particles(p: &mut ObjParticles) -> Result<(), String> {
    if ![p.offset.0, p.offset.1, p.radius, p.density].iter().all(|v| v.is_finite()) {
        return Err("particles have a bad offset, radius or density".into());
    }
    if p.effect.is_empty() {
        return Err("particles need an effect".into());
    }
    p.radius = p.radius.clamp(0.0, MAX_PARTICLE_RADIUS);
    p.density = p.density.clamp(0.0, 1.0);
    p.tint = p.tint.map(|c| c & 0xffffff);
    Ok(())
}

/// Checks a PC or NPC from a view and clamps its values (design/tokens.md).
pub fn clean_character(mut c: Character) -> Result<Character, String> {
    c.name = c.name.trim().to_owned();
    c.role = c.role.trim().to_owned();
    c.color &= 0xffffff;
    if !c.at.is_none_or(|(x, y)| x.is_finite() && y.is_finite()) {
        return Err("token has a bad position".into());
    }
    if !TOKEN_SIZES.contains(&c.size) {
        return Err("token has a bad size".into());
    }
    if let Some(p) = &mut c.picture {
        if !crate::maps::plain_file_name(&p.file) || ![p.center.0, p.center.1, p.zoom].iter().all(|v| v.is_finite()) {
            return Err("token has a bad picture".into());
        }
        p.center = (p.center.0.clamp(0.0, 1.0), p.center.1.clamp(0.0, 1.0));
        p.zoom = p.zoom.clamp(PICTURE_ZOOM.0, PICTURE_ZOOM.1);
    }
    c.light.as_mut().map_or(Ok(()), clean_light)?;
    c.particles.as_mut().map_or(Ok(()), clean_particles)?;
    c.sheet = c.sheet.map(Sheet::clean);
    Ok(c)
}

/// Checks an object from a view and clamps its values (design/hierarchy.md).
fn clean_object(mut o: MapObject) -> Result<MapObject, String> {
    let finite = [o.pos.0, o.pos.1, o.rotation, o.scale].iter().all(|v| v.is_finite());
    if !finite {
        return Err("object has a bad position, rotation or scale".into());
    }
    if o.sprite.is_none() && o.light.is_none() && o.particles.is_none() && o.point.is_none() {
        return Err("an object needs a sprite, a light, particles or a point".into());
    }
    o.name = o.name.map(|n| n.trim().to_owned()).filter(|n| !n.is_empty());
    o.rotation = o.rotation.rem_euclid(360.0);
    o.scale = o.scale.clamp(OBJECT_SCALE.0, OBJECT_SCALE.1);
    o.light.as_mut().map_or(Ok(()), clean_light)?;
    o.particles.as_mut().map_or(Ok(()), clean_particles)?;
    if let Some(p) = &mut o.point {
        if p.tools.iter().flat_map(|t| &t.files).chain(&p.handouts).any(|f| !crate::maps::plain_file_name(f)) {
            return Err("point has a bad file name".into());
        }
        if !board::clue_ids_unique(p) {
            return Err("two clues have the same id".into());
        }
        // A skill's block is its rows: without any there is nothing to show.
        p.skills.retain(|s| !s.checks.is_empty());
        p.skills.iter_mut().for_each(|s| s.name = s.name.trim().to_owned());
        for t in &mut p.tools {
            t.name = t.name.trim().to_owned();
            match &mut t.setup {
                Some(ToolSetup::Lab { dice }) => *dice = (*dice).clamp(4, 6),
                Some(ToolSetup::Radio { phrases, decoys }) => {
                    phrases.iter_mut().chain([decoys]).for_each(|groups| groups.retain(|g| !g.trim().is_empty()));
                    phrases.retain(|p| !p.is_empty());
                }
                Some(ToolSetup::Emf { .. } | ToolSetup::Thermometer { .. }) | None => {}
            }
        }
        for c in &mut p.access {
            match &mut c.kind {
                ChallengeKind::Lock { dice, die, .. } => {
                    if ![4, 6, 8, 10, 12].contains(die) {
                        return Err("a lock has a bad die".into());
                    }
                    *dice = (*dice).clamp(1, 9);
                }
                ChallengeKind::Hack { dice, .. } => *dice = (*dice).clamp(4, 7),
                _ => {}
            }
        }
    }
    Ok(o)
}

/// Prepared edits that take a handout off every point, tool and scene.
fn unlink_handout(map: &Map, file: &str) -> Vec<Command> {
    let gone = |files: &mut Vec<String>| files.retain(|f| f != file);
    let objects = map.layers.iter().flat_map(|l| l.objects.iter().enumerate().map(|(i, o)| (l.id, i, o)));
    let objects = objects.filter_map(|(layer, index, old)| {
        let mut new = old.clone();
        let p = new.point.as_mut()?;
        gone(&mut p.handouts);
        p.tools.iter_mut().for_each(|t| gone(&mut t.files));
        (new != *old).then(|| Command::EditObject { layer, index, old: Some(old.clone()), new: Some(new) })
    });
    let areas = map.areas.iter().filter_map(|old| {
        let mut new = old.clone();
        gone(&mut new.scene.handouts);
        (new != *old).then(|| Command::EditArea { old: Some(old.clone()), new: Some(new) })
    });
    objects.chain(areas).collect()
}

/// Whether an object edit only uses the map and doesn't build it: a bare point, or an object whose name or point
/// changes, or whose light or effect is switched on or off. A layer's lock allows it (design/prepare.md, design/play.md).
fn only_uses(old: Option<&MapObject>, new: Option<&MapObject>) -> bool {
    match (old, new) {
        (Some(o), Some(n)) if !o.bare_point() => {
            let mut same = MapObject { name: o.name.clone(), point: o.point.clone(), ..n.clone() };
            if let (Some(a), Some(b)) = (&mut same.light, &o.light) {
                a.on = b.on;
            }
            if let (Some(a), Some(b)) = (&mut same.particles, &o.particles) {
                a.on = b.on;
            }
            *o == same
        }
        _ => [old, new].into_iter().flatten().all(MapObject::bare_point),
    }
}

/// Whether a wall edit only opens or shuts a door, which a layer's lock allows too.
fn only_turns(e: &EdgeChange) -> bool {
    let (Some(old), Some(new)) = (e.old, e.new) else { return false };
    let (Some(from), Some(to)) = (old.opening, new.opening) else { return false };
    new == EdgeWall { opening: Some(Opening { open: to.open, outward: to.outward, ..from }), ..old }
}

/// One change per place, with what grows there now as `old`; places that stay the same are dropped.
fn merge_plants<P: Copy + Eq + Hash>(changes: Vec<PlantChange<P>>, types: &[PlantType], at: impl Fn(P) -> PlantTypeId) -> Result<Vec<PlantChange<P>>, String> {
    let mut index: HashMap<P, usize> = HashMap::new();
    let mut merged: Vec<PlantChange<P>> = Vec::with_capacity(changes.len());
    for PlantChange { pos, new, .. } in changes {
        if new != 0 && !types.iter().any(|t| t.id == new) {
            return Err("unknown plant type".into());
        }
        match index.get(&pos) {
            Some(&i) => merged[i].new = new,
            None => {
                index.insert(pos, merged.len());
                merged.push(PlantChange { pos, old: at(pos), new });
            }
        }
    }
    merged.retain(|c| c.old != c.new);
    Ok(merged)
}

fn swap_plants<P>(changes: Vec<PlantChange<P>>) -> Vec<PlantChange<P>> {
    changes.into_iter().map(|c| PlantChange { pos: c.pos, old: c.new, new: c.old }).collect()
}
