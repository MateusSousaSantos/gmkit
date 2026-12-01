//! Owns the map and its undo/redo history.

use crate::command::Command;
use crate::map::Map;
use std::{fs, path::Path};

const MAP_FILE: &str = "map.ron";

#[derive(Default)]
pub struct Editor {
    pub map: Map,
    undo: Vec<Command>,
    redo: Vec<Command>,
}

impl Editor {
    /// Applies a command and returns what views should apply (`None` if it was a no-op).
    pub fn apply(&mut self, cmd: Command) -> Result<Option<Command>, String> {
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

    /// Replaces the map with `<dir>/map.ron` and clears history.
    pub fn load(&mut self, dir: &Path) -> Result<(), String> {
        let text = fs::read_to_string(dir.join(MAP_FILE)).map_err(|e| e.to_string())?;
        *self = Self { map: ron::from_str(&text).map_err(|e| e.to_string())?, ..Default::default() };
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::command::Cell;
    use crate::map::TileCoord;

    fn paint(x: i32, tile: u16) -> Command {
        Command::PaintTiles { layer: 1, cells: vec![Cell { pos: TileCoord(x, 0), old: None, new: Some(tile) }] }
    }

    #[test]
    fn undo_redo_round_trip() {
        let mut ed = Editor::default();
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
        assert!(ed.apply(paint(0, 1)).unwrap().is_none(), "same tile is a no-op");
    }

    #[test]
    fn save_load_round_trip() {
        let dir = std::env::temp_dir().join("gmkit-test-map");
        let mut ed = Editor::default();
        ed.apply(paint(-40, 3)).unwrap();
        ed.save(&dir).unwrap();
        let mut loaded = Editor::default();
        loaded.load(&dir).unwrap();
        assert_eq!(loaded.map.layer(1).unwrap().get(TileCoord(-40, 0)), Some(3));
    }
}
