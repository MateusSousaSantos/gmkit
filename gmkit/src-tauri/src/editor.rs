//! Owns the map and its undo/redo history.

use crate::command::Command;
use crate::map::{Map, Terrain};
use std::{fs, path::Path};

const MAP_FILE: &str = "map.ron";

pub struct Editor {
    pub map: Map,
    /// Terrain stack for new layers, from the built-in manifest (design/library.md).
    defaults: Vec<Terrain>,
    undo: Vec<Command>,
    redo: Vec<Command>,
}

impl Editor {
    pub fn new(defaults: Vec<Terrain>) -> Self {
        Self { map: Map::new(defaults.clone()), defaults, undo: Vec::new(), redo: Vec::new() }
    }

    /// Applies a command and returns what views should apply (`None` if it was a no-op).
    pub fn apply(&mut self, mut cmd: Command) -> Result<Option<Command>, String> {
        if let Command::AddLayer { layer, .. } = &mut cmd
            && layer.terrains.is_empty()
        {
            layer.terrains = self.defaults.clone();
        }
        let Some(cmd) = cmd.prepare(&mut self.map)? else { return Ok(None) };
        cmd.apply(&mut self.map);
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

    /// Writes `<dir>/map.ron` via a temp file and atomic rename.
    pub fn save(&self, dir: &Path) -> Result<(), String> {
        let text = ron::ser::to_string_pretty(&self.map, Default::default()).map_err(|e| e.to_string())?;
        fs::create_dir_all(dir).map_err(|e| e.to_string())?;
        let tmp = dir.join(format!("{MAP_FILE}.tmp"));
        fs::write(&tmp, text).map_err(|e| e.to_string())?;
        fs::rename(&tmp, dir.join(MAP_FILE)).map_err(|e| e.to_string())
    }

    /// Replaces the map with `<dir>/map.ron` and clears history. Terrains added to
    /// the manifest since the map was saved are appended to each layer's stack.
    pub fn load(&mut self, dir: &Path) -> Result<(), String> {
        let text = fs::read_to_string(dir.join(MAP_FILE)).map_err(|e| e.to_string())?;
        let mut map: Map = ron::from_str(&text).map_err(|e| e.to_string())?;
        for layer in &mut map.layers {
            for t in &self.defaults {
                if t.atlas.is_none() || layer.terrains.iter().any(|have| have.atlas == t.atlas) {
                    continue;
                }
                let id = layer.terrains.iter().map(|have| have.id + 1).max().unwrap_or(0);
                layer.terrains.push(Terrain { id, ..t.clone() });
            }
        }
        *self = Self { map, defaults: std::mem::take(&mut self.defaults), undo: Vec::new(), redo: Vec::new() };
        Ok(())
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
        assert_eq!(loaded.map.seed, ed.map.seed, "seed is saved so the map looks the same");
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
    fn edit_layer_and_lock() {
        use crate::command::LayerProps;
        let mut ed = Editor::new(crate::map::test_terrains());
        let props = |name: &str, opacity| LayerProps { name: name.into(), opacity, variation: 1.0 };
        ed.apply(Command::EditLayer { layer: 1, old: props("", 0.0), new: LayerProps { variation: 2.0, ..props(" Floor ", 0.5) } })
            .unwrap();
        assert_eq!(ed.map.layers[0].variation, 1.0, "variation is clamped");
        ed.apply(Command::EditLayer { layer: 1, old: props("", 0.0), new: LayerProps { variation: 0.25, ..props("Floor", 0.5) } })
            .unwrap();
        assert_eq!(ed.map.layers[0].variation, 0.25);
        ed.undo();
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
}
