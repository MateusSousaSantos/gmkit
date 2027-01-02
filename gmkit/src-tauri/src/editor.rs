//! Owns the map and its undo/redo history.

use crate::board;
use crate::command::Command;
use crate::map::{MAX_SLOT_TYPES, Map, OpeningType, PlantType, Terrain, WallType};
use crate::maps;
use std::path::{Path, PathBuf};

pub struct Editor {
    pub map: Map,
    /// The open map's folder in the maps folder (design/home.md); `None` before one is opened.
    pub dir: Option<PathBuf>,
    /// Terrain stack for new layers, from the built-in manifest (design/library.md).
    defaults: Vec<Terrain>,
    /// Wall types for new layers, from the built-in wall manifest.
    wall_defaults: Vec<WallType>,
    /// Door and window types for new layers, from the built-in opening manifest.
    opening_defaults: Vec<OpeningType>,
    /// Grass types for new layers, from the built-in grass manifest.
    grass_defaults: Vec<PlantType>,
    /// Tree types for new layers, from the built-in tree manifest.
    tree_defaults: Vec<PlantType>,
    undo: Vec<Command>,
    redo: Vec<Command>,
}

impl Editor {
    pub fn new(defaults: Vec<Terrain>) -> Self {
        Self { map: Map::new(defaults.clone()), dir: None, defaults, wall_defaults: Vec::new(), opening_defaults: Vec::new(), grass_defaults: Vec::new(), tree_defaults: Vec::new(), undo: Vec::new(), redo: Vec::new() }
    }

    /// Sets the wall types for new layers and gives them to the starting map.
    pub fn with_walls(mut self, walls: Vec<WallType>) -> Self {
        for layer in &mut self.map.layers {
            if layer.wall_types.is_empty() {
                layer.wall_types = walls.clone();
            }
        }
        self.wall_defaults = walls;
        self
    }

    /// Sets the door and window types for new layers and gives them to the starting map.
    pub fn with_openings(mut self, openings: Vec<OpeningType>) -> Self {
        for layer in &mut self.map.layers {
            if layer.opening_types.is_empty() {
                layer.opening_types = openings.clone();
            }
        }
        self.opening_defaults = openings;
        self
    }

    /// Sets the grass and tree types for new layers and gives them to the starting map.
    pub fn with_plants(mut self, grass: Vec<PlantType>, trees: Vec<PlantType>) -> Self {
        for layer in &mut self.map.layers {
            if layer.grass_types.is_empty() {
                layer.grass_types = grass.clone();
            }
            if layer.tree_types.is_empty() {
                layer.tree_types = trees.clone();
            }
        }
        self.grass_defaults = grass;
        self.tree_defaults = trees;
        self
    }

    /// Applies a command and returns what views should apply (`None` if it was a no-op).
    pub fn apply(&mut self, mut cmd: Command) -> Result<Option<Command>, String> {
        if let Command::AddLayer { layer, .. } = &mut cmd {
            if layer.terrains.is_empty() {
                layer.terrains = self.defaults.clone();
            }
            if layer.wall_types.is_empty() {
                layer.wall_types = self.wall_defaults.clone();
            }
            if layer.opening_types.is_empty() {
                layer.opening_types = self.opening_defaults.clone();
            }
            if layer.grass_types.is_empty() {
                layer.grass_types = self.grass_defaults.clone();
            }
            if layer.tree_types.is_empty() {
                layer.tree_types = self.tree_defaults.clone();
            }
        }
        let Some(cmd) = cmd.prepare(&mut self.map)? else { return Ok(None) };
        cmd.apply(&mut self.map);
        let mut loose = board::loose_ends(&mut self.map);
        let cmd = if loose.is_empty() {
            cmd
        } else {
            loose.insert(0, cmd);
            Command::Batch { commands: loose }
        };
        self.undo.push(cmd.clone());
        self.redo.clear();
        Ok(Some(cmd))
    }

    /// Reverts the last command and returns its inverse for views to apply.
    pub fn undo(&mut self) -> Option<Command> {
        let cmd = self.undo.pop()?;
        let inverse = cmd.inverse();
        inverse.apply(&mut self.map);
        self.redo.push(cmd);
        Some(inverse)
    }

    pub fn redo(&mut self) -> Option<Command> {
        let cmd = self.redo.pop()?;
        cmd.apply(&mut self.map);
        self.undo.push(cmd.clone());
        Some(cmd)
    }

    /// Starts an empty history: play and the other modes never undo each other's edits (design/play.md).
    pub fn forget_history(&mut self) {
        self.undo.clear();
        self.redo.clear();
    }

    /// Writes `<dir>/map.ron` via a temp file and atomic rename.
    pub fn save(&self, dir: &Path) -> Result<(), String> {
        maps::write(&self.map, dir)
    }

    /// Saves to the open map's folder, first moving the folder if the map was renamed. Returns the folder.
    pub fn save_own(&mut self) -> Result<PathBuf, String> {
        let dir = self.dir.as_ref().ok_or("no map is open")?;
        let dir = maps::follow_name(dir, &self.map.settings.name)?;
        self.dir = Some(dir.clone());
        // In a session they are saved with it (sessions.rs, `keep_characters`).
        if crate::sessions::session_of(&dir).is_some() {
            let characters = std::mem::take(&mut self.map.characters);
            let saved = self.save(&dir);
            self.map.characters = characters;
            saved?;
        } else {
            self.save(&dir)?;
        }
        Ok(dir)
    }

    /// Starts a fresh map named `name` in a new folder under `root` and saves it. Returns the folder.
    pub fn create(&mut self, root: &Path, name: &str) -> Result<PathBuf, String> {
        let name = name.trim();
        if name.is_empty() {
            return Err("name can't be empty".into());
        }
        let mut fresh = Editor::new(std::mem::take(&mut self.defaults))
            .with_walls(std::mem::take(&mut self.wall_defaults))
            .with_openings(std::mem::take(&mut self.opening_defaults))
            .with_plants(std::mem::take(&mut self.grass_defaults), std::mem::take(&mut self.tree_defaults));
        fresh.map.settings.name = name.into();
        let dir = maps::free_dir(root, name, None);
        fresh.dir = Some(dir.clone());
        *self = fresh;
        self.save(&dir)?;
        Ok(dir)
    }

    /// Replaces the map with `<dir>/map.ron` and clears history. Terrains added to
    /// the manifest since the map was saved are appended to each layer's stack; same for wall, door and window, grass and tree types.
    pub fn load(&mut self, dir: &Path) -> Result<(), String> {
        let mut map = maps::read(dir)?;
        for layer in &mut map.layers {
            for t in &self.defaults {
                if t.atlas.is_none() || layer.terrains.iter().any(|have| have.atlas == t.atlas) {
                    continue;
                }
                let id = layer.terrains.iter().map(|have| have.id + 1).max().unwrap_or(0);
                layer.terrains.push(Terrain { id, ..t.clone() });
            }
            for w in &self.wall_defaults {
                if w.atlas.is_none() || layer.wall_types.iter().any(|have| have.atlas == w.atlas) {
                    continue;
                }
                let id = layer.wall_types.iter().map(|have| have.id + 1).max().unwrap_or(0);
                layer.wall_types.push(WallType { id, ..w.clone() });
            }
            for o in &self.opening_defaults {
                if o.atlas.is_none() || layer.opening_types.iter().any(|have| have.atlas == o.atlas) {
                    continue;
                }
                let id = layer.opening_types.iter().map(|have| have.id + 1).max().unwrap_or(0);
                layer.opening_types.push(OpeningType { id, ..o.clone() });
            }
            add_new_plants(&mut layer.grass_types, &self.grass_defaults);
            add_new_plants(&mut layer.tree_types, &self.tree_defaults);
        }
        *self = Self {
            map,
            dir: Some(dir.to_path_buf()),
            defaults: std::mem::take(&mut self.defaults),
            wall_defaults: std::mem::take(&mut self.wall_defaults),
            opening_defaults: std::mem::take(&mut self.opening_defaults),
            grass_defaults: std::mem::take(&mut self.grass_defaults),
            tree_defaults: std::mem::take(&mut self.tree_defaults),
            undo: Vec::new(),
            redo: Vec::new(),
        };
        Ok(())
    }
}

/// Appends the default types a saved layer doesn't have yet.
fn add_new_plants(types: &mut Vec<PlantType>, defaults: &[PlantType]) {
    for d in defaults {
        if d.atlas.is_none() || types.iter().any(|have| have.atlas == d.atlas) {
            continue;
        }
        let id = types.iter().map(|have| have.id + 1).max().unwrap_or(1);
        if id as usize > MAX_SLOT_TYPES {
            break; // no letter left to save it with
        }
        types.push(PlantType { id, ..d.clone() });
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::command::Cell;
    use crate::map::TileCoord;

    fn paint(x: i32, tile: u16) -> Command {
        Command::PaintCells { layer: 1, cells: vec![Cell { pos: TileCoord(x, 0), old: None, new: Some(tile) }] }
    }

    #[test]
    fn undo_redo_round_trip() {
        let mut ed = Editor::new(crate::map::test_terrains());
        ed.apply(paint(0, 1)).unwrap();
        ed.apply(paint(0, 2)).unwrap();
        let ground = |ed: &Editor| ed.map.layer(1).unwrap().get(TileCoord(0, 0));
        assert_eq!(ground(&ed), Some(2));
        ed.undo();
        assert_eq!(ground(&ed), Some(1));
        ed.undo();
        assert_eq!(ground(&ed), None);
        ed.redo();
        assert_eq!(ground(&ed), Some(1));
        assert!(ed.apply(paint(0, 1)).unwrap().is_none(), "same terrain is a no-op");
        assert!(ed.apply(paint(0, 99)).is_err(), "terrain not in the layer is rejected");
    }

    #[test]
    fn save_load_round_trip() {
        let dir = std::env::temp_dir().join("gmkit-test-map");
        let mut ed = Editor::new(crate::map::test_terrains());
        ed.apply(paint(-40, 3)).unwrap();
        ed.save(&dir).unwrap();
        let mut loaded = Editor::new(crate::map::test_terrains());
        loaded.load(&dir).unwrap();
        assert_eq!(loaded.map.layer(1).unwrap().get(TileCoord(-40, 0)), Some(3));
        assert_eq!(loaded.map.settings, ed.map.settings, "settings (and so the seed) are saved");
    }

    #[test]
    fn load_appends_new_manifest_terrains() {
        let dir = std::env::temp_dir().join("gmkit-test-map-manifest");
        let named = |id: usize, atlas: &str| Terrain { atlas: Some(atlas.into()), ..crate::map::test_terrains()[id].clone() };
        Editor::new(vec![named(0, "builtin:terrain/a")]).save(&dir).unwrap();
        let mut ed = Editor::new(vec![named(0, "builtin:terrain/a"), named(1, "builtin:terrain/b")]);
        ed.load(&dir).unwrap();
        let atlases: Vec<(u16, String)> = ed.map.layers[0].terrains.iter().map(|t| (t.id, t.atlas.clone().unwrap())).collect();
        assert_eq!(atlases, [(0, "builtin:terrain/a".into()), (1, "builtin:terrain/b".into())]);
    }

    #[test]
    fn variant_weights_are_undoable_and_never_all_zero() {
        let mut ed = Editor::new(crate::map::test_terrains());
        let old = ed.map.layers[0].terrains[2].clone();
        let with = |w: Vec<u32>| Terrain { variant_weights: Some(w), ..old.clone() };
        assert!(ed.apply(Command::EditTerrain { layer: 1, old: old.clone(), new: with(vec![0, 0]) }).is_err());
        ed.apply(Command::EditTerrain { layer: 1, old: old.clone(), new: with(vec![3, 0, 1]) }).unwrap();
        assert_eq!(ed.map.layers[0].terrains[2].variant_weights, Some(vec![3, 0, 1]));
        ed.undo();
        assert_eq!(ed.map.layers[0].terrains[2].variant_weights, None);
    }

    #[test]
    fn edit_map_settings() {
        use crate::map::MapSettings;
        let mut ed = Editor::new(crate::map::test_terrains());
        let old = ed.map.settings.clone();
        let with = |f: fn(&mut MapSettings)| {
            let mut s = old.clone();
            f(&mut s);
            Command::EditMap { old: old.clone(), new: s }
        };
        assert!(ed.apply(with(|s| s.name = " ".into())).is_err(), "empty name");
        assert!(ed.apply(with(|s| s.weather.fog = f32::NAN)).is_err(), "bad weather");
        ed.apply(with(|s| {
            s.weather.amount = 3.0;
            s.weather.wind_dir = -90.0;
        }))
        .unwrap();
        assert_eq!((ed.map.settings.weather.amount, ed.map.settings.weather.wind_dir), (1.0, 270.0));
        ed.undo();
        ed.apply(with(|s| {
            s.name = " Caves ".into();
            s.variation = 2.0;
        }))
        .unwrap();
        let s = &ed.map.settings;
        assert_eq!((s.name.as_str(), s.variation), ("Caves", 1.0), "name trimmed, variation clamped");
        ed.undo();
        assert_eq!(ed.map.settings, old);
    }

    #[test]
    fn edit_layer_and_lock() {
        use crate::command::LayerProps;
        let mut ed = Editor::new(crate::map::test_terrains());
        let props = |name: &str, opacity| LayerProps { name: name.into(), opacity };
        ed.apply(Command::EditLayer { layer: 1, old: props("", 0.0), new: props(" Floor ", 0.5) }).unwrap();
        assert_eq!((ed.map.layers[0].name.as_str(), ed.map.layers[0].opacity), ("Floor", 0.5));
        ed.undo();
        assert_eq!((ed.map.layers[0].name.as_str(), ed.map.layers[0].opacity), ("Ground", 1.0));
        assert!(ed.apply(Command::EditLayer { layer: 1, old: props("", 0.0), new: props(" ", 1.0) }).is_err());

        let top = crate::map::Layer::new(0, "Top", Vec::new());
        ed.apply(Command::AddLayer { index: 1, layer: top }).unwrap();
        ed.map.layers[0].locked = true;
        assert!(ed.apply(paint(0, 1)).is_err(), "locked layer can't be painted");
        assert!(ed.apply(Command::ReorderLayer { from: 0, to: 1 }).is_err(), "locked layer can't move");
        let meta = ed.map.layers[0].clone();
        assert!(ed.apply(Command::RemoveLayer { index: 0, layer: meta }).is_err(), "locked layer can't be removed");
        ed.apply(Command::ReorderLayer { from: 1, to: 0 }).expect("others can move past it");
    }

    #[test]
    fn edge_walls_undo_and_save() {
        use crate::command::EdgeChange;
        use crate::map::{EdgeCoord, EdgeWall};
        let mut ed = Editor::new(crate::map::test_terrains());
        ed.map.layers[0].wall_types = crate::map::test_wall_types();
        let (stone, wood) = (EdgeWall::new(0), EdgeWall::new(1));
        let set = |edge, new| EdgeChange { edge, old: None, new };
        let a = EdgeCoord::top(-3, 2);
        let b = EdgeCoord::left(-3, 2);
        let c = EdgeCoord::corner(-8, 2);
        let applied = ed
            .apply(Command::PaintEdges { layer: 1, edges: vec![set(a, Some(stone)), set(b, Some(stone)), set(b, Some(wood)), set(c, Some(stone))] })
            .unwrap();
        let Some(Command::PaintEdges { edges, .. }) = applied else { panic!("expected PaintEdges") };
        assert_eq!(edges.len(), 3, "repeated edges in one stroke are merged");
        let at = |ed: &Editor, e| ed.map.layers[0].wall(e);
        assert_eq!((at(&ed, a), at(&ed, b), at(&ed, c)), (Some(stone), Some(wood), Some(stone)));

        let dir = std::env::temp_dir().join("gmkit-test-walls");
        ed.save(&dir).unwrap();
        let mut loaded = Editor::new(crate::map::test_terrains());
        loaded.load(&dir).unwrap();
        assert_eq!((at(&loaded, a), at(&loaded, b), at(&loaded, c)), (Some(stone), Some(wood), Some(stone)));
        let json = serde_json::to_string(&loaded.map).unwrap();
        assert!(serde_json::from_str::<Map>(&json).is_ok(), "views get walls as JSON too");

        ed.undo();
        assert_eq!((at(&ed, a), at(&ed, b), at(&ed, c)), (None, None, None));
        assert!(ed.map.layers[0].walls.is_empty());
        assert!(ed.apply(Command::PaintEdges { layer: 1, edges: vec![set(a, None)] }).unwrap().is_none(), "no-op");
        let bad = EdgeWall::new(9);
        assert!(ed.apply(Command::PaintEdges { layer: 1, edges: vec![set(a, Some(bad))] }).is_err(), "unknown wall type");
    }

    #[test]
    fn maps_saved_before_walls_still_load() {
        let mut ed = Editor::new(crate::map::test_terrains());
        ed.apply(paint(0, 1)).unwrap();
        let text = ron::ser::to_string(&ed.map).unwrap();
        let old = text.replace(",wall_types:[],walls:[]", "");
        assert_ne!(old, text, "test must strip the new fields");
        let map: Map = ron::from_str(&old).unwrap();
        assert!(map.layers[0].walls.is_empty() && map.layers[0].wall_types.is_empty());
    }

    #[test]
    fn wall_types_reach_new_layers_and_old_maps() {
        let dir = std::env::temp_dir().join("gmkit-test-map-walls-manifest");
        let walls = crate::map::test_wall_types();
        let named = |w: &WallType, atlas: &str| WallType { atlas: Some(atlas.into()), ..w.clone() };
        let stone = named(&walls[0], "builtin:wall/stone");
        let wood = named(&walls[1], "builtin:wall/wood");
        Editor::new(crate::map::test_terrains()).save(&dir).unwrap(); // saved before walls existed
        let mut ed = Editor::new(crate::map::test_terrains()).with_walls(vec![stone.clone(), wood.clone()]);
        assert_eq!(ed.map.layers[0].wall_types.len(), 2, "the starting map gets them");
        ed.load(&dir).unwrap();
        let atlases: Vec<_> = ed.map.layers[0].wall_types.iter().map(|w| (w.id, w.atlas.clone().unwrap())).collect();
        assert_eq!(atlases, [(0, "builtin:wall/stone".into()), (1, "builtin:wall/wood".into())]);
        ed.apply(Command::AddLayer { index: 1, layer: crate::map::Layer::new(0, "Walls", Vec::new()) }).unwrap();
        assert_eq!(ed.map.layers[1].wall_types, vec![stone, wood], "new layers get them");
    }

    #[test]
    fn batch_erases_tiles_and_walls_in_one_step() {
        use crate::command::EdgeChange;
        use crate::map::{EdgeCoord, EdgeWall};
        let mut ed = Editor::new(crate::map::test_terrains());
        ed.map.layers[0].wall_types = crate::map::test_wall_types();
        let edge = EdgeCoord::top(0, 0);
        let wall = Some(EdgeWall::new(0));
        ed.apply(paint(0, 1)).unwrap();
        ed.apply(Command::PaintEdges { layer: 1, edges: vec![EdgeChange { edge, old: None, new: wall }] }).unwrap();
        let erase = |new_cell: Option<u16>| Command::Batch {
            commands: vec![
                Command::PaintCells { layer: 1, cells: vec![Cell { pos: TileCoord(0, 0), old: None, new: new_cell }] },
                Command::PaintEdges { layer: 1, edges: vec![EdgeChange { edge, old: None, new: None }] },
            ],
        };
        let state = |ed: &Editor| (ed.map.layers[0].get(TileCoord(0, 0)), ed.map.layers[0].wall(edge));
        let before = state(&ed);
        assert!(matches!(ed.apply(erase(None)).unwrap(), Some(Command::Batch { .. })));
        assert_eq!(state(&ed), (None, None));
        ed.undo();
        assert_eq!(state(&ed), before, "one undo restores both");
        assert!(ed.apply(erase(Some(99))).is_err(), "a bad part rejects the whole batch");
        assert_eq!(state(&ed), before, "and leaves the map untouched");
        ed.redo();
        assert_eq!(state(&ed), (None, None), "the failed batch left redo history alone");
    }

    #[test]
    fn plants_paint_undo_and_save() {
        use crate::command::PlantChange;
        use crate::map::{PlantType, SlotCoord};
        let types = |names: &[&str]| names.iter().zip(1..).map(|(n, id)| PlantType { id, name: n.to_string(), atlas: Some(n.to_string()), color: 0 }).collect::<Vec<_>>();
        let mut ed = Editor::new(crate::map::test_terrains()).with_plants(types(&["short", "tall"]), types(&["oak", "pine"]));
        let slot = |x, y, new| PlantChange { pos: SlotCoord(x, y), old: 0, new };
        let cell = |x, y, new| PlantChange { pos: TileCoord(x, y), old: 0, new };
        let stroke = |grass, trees| Command::PaintPlants { layer: 1, grass, trees };
        let at = |ed: &Editor| {
            let l = &ed.map.layers[0];
            (l.grass_at(SlotCoord(-1, 0)), l.grass_at(SlotCoord(200, 3)), l.tree_at(TileCoord(-1, 0)), l.tree_at(TileCoord(40, 3)), l.tree_at(TileCoord(0, 0)))
        };
        let applied = ed.apply(stroke(vec![slot(-1, 0, 1), slot(-1, 0, 2), slot(200, 3, 1)], vec![cell(-1, 0, 1), cell(-1, 0, 2), cell(40, 3, 1)])).unwrap();
        let Some(Command::PaintPlants { grass, trees, .. }) = applied else { panic!("expected PaintPlants") };
        assert_eq!((grass.len(), trees.len()), (2, 2), "repeated places in one stroke are merged");
        assert_eq!(at(&ed), (2, 1, 2, 1, 0));
        assert!(ed.apply(stroke(vec![slot(-1, 0, 2)], vec![cell(-1, 0, 2)])).unwrap().is_none(), "same plants are a no-op");
        assert!(ed.apply(stroke(vec![slot(0, 0, 9)], vec![])).is_err(), "unknown grass");
        assert!(ed.apply(stroke(vec![slot(0, 0, 1)], vec![cell(0, 0, 9)])).is_err(), "unknown tree");

        let dir = std::env::temp_dir().join("gmkit-test-plants");
        ed.save(&dir).unwrap();
        let mut loaded = Editor::new(crate::map::test_terrains()).with_plants(types(&["short", "tall", "dry"]), types(&["oak", "pine", "bush"]));
        loaded.load(&dir).unwrap();
        let (was, now) = (&ed.map.layers[0], &loaded.map.layers[0]);
        assert_eq!((&now.grass, &now.trees), (&was.grass, &was.trees));
        assert_eq!((now.grass_types.len(), now.tree_types.len()), (3, 3), "types new in the manifests reach saved maps");
        let json = serde_json::to_string(&loaded.map).unwrap();
        assert_eq!(serde_json::from_str::<Map>(&json).unwrap().layers[0].grass, was.grass);

        ed.map.layers[0].locked = true;
        assert!(ed.apply(stroke(vec![slot(0, 0, 1)], vec![])).is_err(), "locked layer");
        ed.map.layers[0].locked = false;
        ed.undo();
        let layer = &ed.map.layers[0];
        assert!(layer.grass.is_empty() && layer.trees.is_empty(), "one undo empties both and drops the chunks");
        ed.redo();
        assert_eq!(at(&ed), (2, 1, 2, 1, 0));
    }

    fn torch() -> crate::map::MapObject {
        use crate::map::{LightAnim, MapObject, ObjLight};
        MapObject {
            id: 0,
            name: Some("  ".into()),
            pos: (2.5, 3.5),
            rotation: -90.0,
            scale: 1.0,
            hidden: false,
            sprite: Some("builtin:props/torch".into()),
            light: Some(ObjLight { offset: (0.0, -0.3), bright: 9.0, dim: 8.0, color: 0xffb060, intensity: 1.0, anim: LightAnim::Flicker, shadows: true, on: true }),
            particles: None,
            point: None,
            blocks_light: true,
        }
    }

    #[test]
    fn points_number_themselves_and_ignore_the_lock() {
        use crate::map::{Challenge, ChallengeKind, Check, MapObject, Point, PointSkill, PointTool, Reading, ToolSetup};
        let mut ed = Editor::new(crate::map::test_terrains());
        let edit = |old: Option<&MapObject>, new: Option<MapObject>| Command::EditObject { layer: 1, index: 99, old: old.cloned(), new };
        let prop = match ed.apply(edit(None, Some(torch()))).unwrap() {
            Some(Command::EditObject { new: Some(o), .. }) => o,
            _ => panic!("added"),
        };
        ed.map.layers[0].locked = true;

        // A prop on a locked layer can be described and named, not moved or deleted.
        let described = MapObject { name: Some("Braços".into()), point: Some(Point::default()), ..prop.clone() };
        ed.apply(edit(Some(&prop), Some(described))).unwrap();
        let described = ed.map.layers[0].objects[0].clone();
        assert_eq!(described.point.as_ref().unwrap().number, 1);
        assert!(ed.apply(edit(Some(&described), Some(MapObject { pos: (9.0, 9.0), ..described.clone() }))).is_err());
        assert!(ed.apply(edit(Some(&described), None)).is_err());
        // What the caller says was there doesn't open the lock.
        let fake = MapObject { sprite: None, light: None, ..described.clone() };
        assert!(ed.apply(edit(Some(&fake), None)).is_err(), "the map's own object counts");
        assert!(ed.apply(edit(Some(&fake), Some(fake.clone()))).is_err(), "can't strip a locked prop");

        // A bare point can be added, moved and deleted there.
        let bare = MapObject { sprite: None, light: None, id: 0, name: Some("Rosto".into()), point: Some(Point::default()), ..torch() };
        ed.apply(edit(None, Some(bare.clone()))).unwrap();
        let placed = ed.map.layers[0].objects[1].clone();
        assert_eq!(placed.point.as_ref().unwrap().number, 2, "next number");
        let mut full = placed.clone();
        full.pos = (4.0, 4.0);
        let tool = |setup| PointTool { id: 0, name: "x".into(), info: String::new(), files: vec![], setup: Some(setup) };
        let skill = |checks| PointSkill { name: " Medicina ".into(), checks };
        *full.point.as_mut().unwrap() = Point {
            number: 2,
            summary: "Olhos abertos".into(),
            skills: vec![skill(vec![Check { id: 0, dt: Some(8), info: "a".into() }, Check { id: 0, dt: None, info: String::new() }]), skill(vec![])],
            access: vec![
                Challenge { kind: ChallengeKind::Lock { dice: 0, die: 6, tries: Some(5), dt: Some(10), goal: None }, notes: "d".into() },
                Challenge { kind: ChallengeKind::Balance, notes: String::new() },
            ],
            tools: vec![
                PointTool { id: 0, name: "EMF".into(), info: "b".into(), files: vec!["a.mp3".into()], setup: None },
                tool(ToolSetup::Lab { dice: 9 }),
                tool(ToolSetup::Radio { phrases: vec![vec!["a casa".into(), " ".into(), "caiu".into()], vec![]], decoys: vec!["nunca".into()] }),
                tool(ToolSetup::Thermometer { reading: Reading::Colder }),
            ],
            handouts: vec![],
            notes: "c".into(),
            area: Some(7),
        };
        ed.apply(edit(Some(&placed), Some(full.clone()))).unwrap();
        let now = ed.map.layers[0].objects[1].clone();
        assert_eq!((now.pos, now.point.as_ref().unwrap().skills.len(), now.point.as_ref().unwrap().skills[0].name.as_str()), ((4.0, 4.0), 1, "Medicina"));
        let p = now.point.as_ref().unwrap();
        assert!(matches!(p.access[0].kind, ChallengeKind::Lock { dice: 1, .. }), "at least one die");
        assert_eq!(p.tools[1].setup, Some(ToolSetup::Lab { dice: 6 }), "4 to 6 dice");
        assert_eq!(p.tools[2].setup, Some(ToolSetup::Radio { phrases: vec![vec!["a casa".into(), "caiu".into()]], decoys: vec!["nunca".into()] }), "empty groups go");
        full.point.as_mut().unwrap().tools[0].files = vec!["../map.ron".into()];
        assert!(ed.apply(edit(Some(&now), Some(full))).is_err(), "files stay in the handouts folder");

        let dir = std::env::temp_dir().join("gmkit-test-points");
        ed.save(&dir).unwrap();
        let mut loaded = Editor::new(crate::map::test_terrains());
        loaded.load(&dir).unwrap();
        assert_eq!(loaded.map.layers[0].objects, ed.map.layers[0].objects);

        ed.apply(edit(Some(&now), None)).unwrap();
        assert_eq!(ed.map.layers[0].objects.len(), 1);
        ed.undo();
        assert_eq!(ed.map.layers[0].objects[1], now);
    }

    #[test]
    fn characters_are_added_placed_and_deleted_with_their_card() {
        use crate::board::{Card, CardOf};
        use crate::map::{Character, CharacterKind, LightAnim, Map, ObjLight, Picture, test_terrains};
        let mut ed = Editor::new(test_terrains());
        let picture = Picture { file: "bruno.png".into(), center: (0.5, 2.0), zoom: 0.1, border: false };
        let light = ObjLight { offset: (0.0, 0.0), bright: 9.0, dim: 3.0, color: 0xffb35c, intensity: 1.0, anim: LightAnim::Flicker, shadows: true, on: true };
        let bruno = Character { id: 1, name: " Bruno ".into(), kind: CharacterKind::Npc, role: "O dono da casa".into(), picture: Some(picture), color: 0xf2c063, size: 1.0, at: None, hidden: false, description: String::new(), notes: String::new(), light: Some(light), particles: None, on: None, sheet: None };
        let edit = |old: Option<&Character>, new: Option<Character>| Command::EditCharacter { old: old.cloned(), new };
        ed.apply(edit(None, Some(bruno.clone()))).unwrap();
        let now = ed.map.characters[0].clone();
        assert_eq!((now.name.as_str(), now.light.as_ref().unwrap().bright), ("Bruno", 3.0));
        assert_eq!(now.picture.as_ref().map(|p| (p.center, p.zoom)), Some(((0.5, 1.0), 1.0)));
        assert!(ed.apply(edit(None, Some(bruno.clone()))).is_err(), "id taken");
        assert!(ed.apply(edit(Some(&now), Some(Character { size: 1.5, ..now.clone() }))).is_err());
        assert!(ed.apply(edit(Some(&now), Some(Character { at: Some((f32::NAN, 0.0)), ..now.clone() }))).is_err());
        let away = Picture { file: "../map.ron".into(), center: (0.5, 0.5), zoom: 1.0, border: true };
        assert!(ed.apply(edit(Some(&now), Some(Character { picture: Some(away), ..now.clone() }))).is_err());

        let placed = Character { at: Some((2.5, 3.5)), ..now.clone() };
        ed.apply(edit(Some(&now), Some(placed.clone()))).unwrap();
        assert!(ed.apply(edit(Some(&placed), Some(placed.clone()))).unwrap().is_none(), "nothing changed");
        let text = ron::to_string(&ed.map).unwrap();
        assert_eq!(ron::from_str::<Map>(&text).unwrap().characters, ed.map.characters);

        let card = Card { id: 1, pos: (0.0, 0.0), size: None, of: CardOf::Character(1) };
        ed.apply(Command::EditCard { old: None, new: Some(card) }).unwrap();
        ed.apply(edit(Some(&placed), None)).unwrap();
        assert_eq!((ed.map.characters.len(), ed.map.board.cards.len()), (0, 0));
        ed.undo();
        assert_eq!((ed.map.characters.clone(), ed.map.board.cards.len()), (vec![placed], 1), "one undo brings both back");
        ed.undo();
        ed.undo();
        assert_eq!(ed.map.characters, [now], "off the map again");
    }

    #[test]
    fn handouts_are_named_linked_and_removed_everywhere() {
        use crate::map::{Area, Handout, MapObject, Point, PointTool, Scene};
        let mut ed = Editor::new(crate::map::test_terrains());
        let handout = |name: &str| Handout { file: "carta.png".into(), name: name.into() };
        let edit = |old: Option<Handout>, new| Command::EditHandout { old, new };
        ed.apply(edit(None, Some(handout(" Carta ")))).unwrap();
        assert_eq!(ed.map.handouts, [handout("Carta")]);
        assert!(ed.apply(edit(None, Some(handout("carta")))).unwrap().is_none(), "adding the file again keeps its name");
        ed.apply(edit(Some(handout("Carta")), Some(handout("Carta de Bruno")))).unwrap();
        assert!(ed.apply(edit(None, Some(Handout { file: "../map.ron".into(), name: "x".into() }))).is_err());

        let files = vec!["carta.png".to_string(), "b.mp3".into()];
        let tool = PointTool { id: 0, name: "Câmera".into(), info: String::new(), files: files.clone(), setup: None };
        let point = Point { handouts: files.clone(), tools: vec![tool], ..Point::default() };
        ed.apply(Command::EditObject { layer: 1, index: 0, old: None, new: Some(MapObject { point: Some(point), ..torch() }) }).unwrap();
        let scene = Scene { handouts: files.clone(), ..Scene::default() };
        ed.apply(Command::EditArea { old: None, new: Some(Area { scene, ..Area::new(0) }) }).unwrap();
        let bad = Scene { handouts: vec!["a/b".into()], ..Scene::default() };
        assert!(ed.apply(Command::EditArea { old: None, new: Some(Area { scene: bad, ..Area::new(0) }) }).is_err());

        // Works on a locked layer: it only changes what is written there.
        ed.map.layers[0].locked = true;
        let links = |ed: &Editor| {
            let p = ed.map.layers[0].objects[0].point.clone().unwrap();
            [p.handouts.len(), p.tools[0].files.len(), ed.map.areas[0].scene.handouts.len()]
        };
        ed.apply(edit(Some(handout("Carta de Bruno")), None)).unwrap();
        assert_eq!((ed.map.handouts.len(), links(&ed)), (0, [1, 1, 1]));
        ed.undo();
        assert_eq!((ed.map.handouts.clone(), links(&ed)), (vec![handout("Carta de Bruno")], [2, 2, 2]), "one undo brings all links back");
        // A file linked without being in the list can go too.
        ed.apply(edit(Some(Handout { file: "b.mp3".into(), name: "b".into() }), None)).unwrap();
        assert_eq!((ed.map.handouts.len(), links(&ed)), (1, [1, 1, 1]));
    }

    #[test]
    fn objects_add_edit_remove_undo_and_save() {
        use crate::map::MapObject;
        let mut ed = Editor::new(crate::map::test_terrains());
        let add = |o: MapObject| Command::EditObject { layer: 1, index: 99, old: None, new: Some(o) };
        let added = ed.apply(add(torch())).unwrap();
        let Some(Command::EditObject { new: Some(o), index: 0, .. }) = added else { panic!("object added at the end") };
        assert_eq!((o.id, o.light.as_ref().unwrap().bright), (1, 8.0), "id assigned, bright clamped to dim");
        assert_eq!((o.name.as_deref(), o.rotation), (None, 270.0), "blank name dropped, rotation wrapped");
        let moved = MapObject { pos: (5.5, 5.5), ..o.clone() };
        let edit = |old: &MapObject, new: Option<MapObject>| Command::EditObject { layer: 1, index: 0, old: Some(old.clone()), new };
        ed.apply(edit(&o, Some(moved.clone()))).unwrap();
        assert_eq!(ed.map.layers[0].objects, vec![moved.clone()]);
        assert!(ed.apply(edit(&o, Some(moved.clone()))).unwrap().is_none(), "no-op");
        let bare = MapObject { sprite: None, light: None, ..moved.clone() };
        assert!(ed.apply(edit(&o, Some(bare.clone()))).is_err(), "an object needs a part");
        let fx = crate::map::ObjParticles { effect: "builtin:effects/embers".into(), offset: (0.0, 0.0), radius: 99.0, density: 2.0, tint: Some(0xff123456), on: true };
        let smoke = MapObject { particles: Some(fx), ..bare };
        let Some(Command::EditObject { new: Some(s), .. }) = ed.apply(edit(&moved, Some(smoke))).unwrap() else { panic!("particles alone are a part") };
        let p = s.particles.as_ref().unwrap();
        assert_eq!((p.radius, p.density, p.tint), (crate::map::MAX_PARTICLE_RADIUS, 1.0, Some(0x123456)), "clamped");
        ed.undo();

        // A second object on top, then remove the bottom one: undo puts it back under, not on top.
        let second = ed.apply(add(MapObject { light: None, ..torch() })).unwrap();
        let Some(Command::EditObject { new: Some(second), index: 1, .. }) = second else { panic!("second on top") };
        assert_eq!(second.id, 2, "ids are not reused");
        ed.apply(edit(&moved, None)).unwrap();
        assert_eq!(ed.map.layers[0].objects, vec![second.clone()]);
        ed.undo();
        assert_eq!(ed.map.layers[0].objects, vec![moved.clone(), second.clone()], "undo restores the order");
        let gone = MapObject { id: 99, ..moved.clone() };
        assert!(ed.apply(edit(&gone, None)).is_err(), "unknown object");

        ed.map.layers[0].locked = true;
        assert!(ed.apply(add(torch())).is_err(), "locked layer");
        ed.map.layers[0].locked = false;
        assert!(ed.apply(Command::EditObject { layer: 7, index: 0, old: None, new: Some(torch()) }).is_err(), "unknown layer");

        let dir = std::env::temp_dir().join("gmkit-test-objects");
        ed.save(&dir).unwrap();
        let mut loaded = Editor::new(crate::map::test_terrains());
        loaded.load(&dir).unwrap();
        assert_eq!(loaded.map.layers[0].objects, ed.map.layers[0].objects);
    }

    #[test]
    fn objects_reorder_and_move_between_layers() {
        use crate::map::Layer;
        let mut ed = Editor::new(crate::map::test_terrains());
        for _ in 0..3 {
            ed.apply(Command::EditObject { layer: 1, index: 99, old: None, new: Some(torch()) }).unwrap();
        }
        ed.apply(Command::AddLayer { index: 1, layer: Layer::new(0, "Top", vec![]) }).unwrap();
        let ids = |ed: &Editor, i: usize| ed.map.layers[i].objects.iter().map(|o| o.id).collect::<Vec<_>>();
        let top = ed.map.layers[1].id;

        ed.apply(Command::MoveObject { from_layer: 1, from: 0, to_layer: 1, to: 2 }).unwrap();
        assert_eq!(ids(&ed, 0), [2, 3, 1], "bottom object moved to the top");
        assert!(ed.apply(Command::MoveObject { from_layer: 1, from: 0, to_layer: 1, to: 3 }).is_err(), "past the end");
        assert!(ed.apply(Command::MoveObject { from_layer: 1, from: 1, to_layer: 1, to: 1 }).unwrap().is_none(), "no-op");

        ed.apply(Command::MoveObject { from_layer: 1, from: 1, to_layer: top, to: 0 }).unwrap();
        assert_eq!((ids(&ed, 0), ids(&ed, 1)), (vec![2, 1], vec![3]), "keeps its id on the other layer");
        ed.undo();
        assert_eq!((ids(&ed, 0), ids(&ed, 1)), (vec![2, 3, 1], vec![]));
        ed.undo();
        assert_eq!(ids(&ed, 0), [1, 2, 3]);

        ed.map.layers[1].locked = true;
        assert!(ed.apply(Command::MoveObject { from_layer: 1, from: 0, to_layer: top, to: 0 }).is_err(), "locked target");
    }

    #[test]
    fn play_area_paints_undoes_and_saves() {
        use crate::command::PlayCell;
        let cell = |x, y, new| PlayCell { pos: TileCoord(x, y), old: false, new };
        let mut ed = Editor::new(crate::map::test_terrains());
        ed.apply(Command::PaintPlayArea { cells: vec![cell(-1, -1, true), cell(31, 0, true), cell(32, 0, true)] }).unwrap();
        assert!(ed.map.playable(TileCoord(-1, -1)) && ed.map.playable(TileCoord(31, 0)) && ed.map.playable(TileCoord(32, 0)));
        assert!(!ed.map.playable(TileCoord(0, 0)));
        assert_eq!(ed.map.play_area.len(), 3);
        assert!(ed.apply(Command::PaintPlayArea { cells: vec![cell(31, 0, true)] }).unwrap().is_none(), "already playable");

        let dir = std::env::temp_dir().join("gmkit-test-play-area");
        ed.save(&dir).unwrap();
        let mut loaded = Editor::new(crate::map::test_terrains());
        loaded.load(&dir).unwrap();
        assert_eq!(loaded.map.play_area, ed.map.play_area);

        // Removing every cell removes the limit; one undo brings it back.
        ed.apply(Command::PaintPlayArea { cells: vec![cell(-1, -1, false), cell(31, 0, false), cell(32, 0, false)] }).unwrap();
        assert!(ed.map.play_area.is_empty());
        ed.undo();
        assert_eq!(loaded.map.play_area, ed.map.play_area);
    }

    #[test]
    fn doors_need_a_wall_and_undo() {
        use crate::command::EdgeChange;
        use crate::map::{EdgeCoord, EdgeWall, Opening};
        let mut ed = Editor::new(crate::map::test_terrains()).with_walls(crate::map::test_wall_types()).with_openings(crate::map::test_opening_types());
        let set = |edge, o: Opening| Command::PaintEdges { layer: 1, edges: vec![EdgeChange { edge, old: None, new: Some(EdgeWall { ty: 0, opening: Some(o) }) }] };
        let edge = EdgeCoord::top(2, 2);
        let door = Opening { ty: 0, hinge_end: true, outward: true, open: 200 };
        let get = |ed: &Editor| ed.map.layers[0].wall(edge).unwrap().opening;
        ed.apply(Command::PaintEdges { layer: 1, edges: vec![EdgeChange { edge, old: None, new: Some(EdgeWall::new(0)) }] }).unwrap();
        ed.apply(set(edge, door)).unwrap();
        assert_eq!(get(&ed), Some(Opening { open: 90, ..door }), "opening is clamped");
        ed.apply(set(edge, Opening { ty: 1, ..door })).unwrap();
        assert_eq!(get(&ed), Some(Opening { ty: 1, hinge_end: false, outward: false, open: 0 }), "a window has no hinges");
        ed.undo();
        assert_eq!(get(&ed).unwrap().ty, 0);
        ed.undo();
        assert_eq!(get(&ed), None, "back to a solid wall");
        assert!(ed.apply(set(EdgeCoord::corner(2, 2), door)).is_err());
        assert!(ed.apply(set(edge, Opening { ty: 99, ..door })).is_err());
        ed.apply(set(edge, door)).unwrap();
        let dir = std::env::temp_dir().join("gmkit-test-doors");
        ed.save(&dir).unwrap();
        ed.load(&dir).unwrap();
        assert_eq!(get(&ed).unwrap().open, 90, "saved");
    }

    #[test]
    fn a_locked_layer_can_still_be_played_on() {
        use crate::command::EdgeChange;
        use crate::map::{EdgeCoord, EdgeWall, MapObject, ObjLight, Opening};
        let mut ed = Editor::new(crate::map::test_terrains()).with_walls(crate::map::test_wall_types()).with_openings(crate::map::test_opening_types());
        let shut = Opening { ty: 0, hinge_end: false, outward: false, open: 0 };
        let set = |opening| Command::PaintEdges { layer: 1, edges: vec![EdgeChange { edge: EdgeCoord::top(2, 2), old: None, new: Some(EdgeWall { ty: 0, opening }) }] };
        ed.apply(set(Some(shut))).unwrap();
        ed.apply(Command::EditObject { layer: 1, index: 0, old: None, new: Some(torch()) }).unwrap();
        ed.map.layers[0].locked = true;

        ed.apply(set(Some(Opening { open: 90, outward: true, ..shut }))).expect("doors open");
        assert!(ed.apply(set(Some(Opening { hinge_end: true, ..shut }))).is_err(), "hinges stay");
        assert!(ed.apply(set(None)).is_err(), "doors stay");

        let lit = ed.map.layers[0].objects[0].clone();
        let light = lit.light.clone().unwrap();
        let edit = |new: MapObject| Command::EditObject { layer: 1, index: 0, old: Some(lit.clone()), new: Some(new) };
        ed.apply(edit(MapObject { light: Some(ObjLight { on: false, ..light.clone() }), ..lit.clone() })).expect("lamps switch off");
        assert!(ed.apply(edit(MapObject { light: Some(ObjLight { dim: 2.0, ..light }), ..lit.clone() })).is_err(), "but are not changed");
        assert!(ed.apply(edit(MapObject { light: None, ..lit.clone() })).is_err());
    }

    #[test]
    fn looks_are_cleaned_saved_and_undone() {
        use crate::map::{Look, Moment, Weather};
        let set = Moment { time: 30.0, custom_sky: false, sun: 0xff123456, sun_level: 2.0, ambient: 0, ambient_level: 0.5, weather: Weather { fog: 3.0, ..Weather::default() } };
        let look = |id, name: &str| Look { id, name: name.into(), set: set.clone() };
        let mut ed = Editor::new(crate::map::test_terrains());
        assert!(ed.apply(Command::EditLook { old: None, new: Some(look(1, " ")) }).is_err(), "needs a name");
        ed.apply(Command::EditLook { old: None, new: Some(look(1, " Noite ")) }).unwrap();
        assert!(ed.apply(Command::EditLook { old: None, new: Some(look(1, "Tarde")) }).is_err(), "id taken");
        let saved = &ed.map.looks[0];
        assert_eq!((saved.name.as_str(), saved.set.time, saved.set.sun, saved.set.sun_level, saved.set.weather.fog), ("Noite", 24.0, 0x123456, 1.0, 1.0));
        let dir = std::env::temp_dir().join("gmkit-test-looks");
        ed.save(&dir).unwrap();
        assert_eq!(maps::read(&dir).unwrap().looks, ed.map.looks);
        ed.undo();
        assert!(ed.map.looks.is_empty());
        ed.forget_history();
        assert!(ed.redo().is_none(), "nothing left to bring back");
    }
}
