//! The maps folder: where it is, and the maps in it (design/home.md).

use crate::map::Map;
use serde::{Deserialize, Serialize};
use std::{
    fs,
    path::{Path, PathBuf},
    time::UNIX_EPOCH,
};

pub const MAP_FILE: &str = "map.ron";
pub const THUMB_FILE: &str = "thumb.png";
const SETTINGS_FILE: &str = "settings.json";

/// App-wide settings, kept in `<app config dir>/settings.json`.
#[derive(Default, Serialize, Deserialize)]
pub struct Settings {
    pub maps_dir: Option<PathBuf>,
}

impl Settings {
    pub fn load(config_dir: &Path) -> Self {
        fs::read_to_string(config_dir.join(SETTINGS_FILE)).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default()
    }

    pub fn save(&self, config_dir: &Path) -> Result<(), String> {
        fs::create_dir_all(config_dir).map_err(|e| e.to_string())?;
        let text = serde_json::to_string_pretty(self).map_err(|e| e.to_string())?;
        fs::write(config_dir.join(SETTINGS_FILE), text).map_err(|e| e.to_string())
    }
}

/// One card in the home gallery.
#[derive(Debug, Serialize)]
pub struct MapEntry {
    pub dir: PathBuf,
    pub name: String,
    /// Last save, in ms since the Unix epoch.
    pub saved: u64,
    /// Thumbnail size in px, if there is one.
    pub thumb: Option<(u32, u32)>,
    /// Painted size in tiles; bigger maps get wider cards. `None` for an empty map.
    pub size: Option<(u32, u32)>,
}

/// Every subfolder of `root` holding a map, newest save first.
pub fn list(root: &Path) -> Result<Vec<MapEntry>, String> {
    let mut maps = Vec::new();
    for entry in fs::read_dir(root).map_err(|e| e.to_string())?.flatten() {
        let dir = entry.path();
        let file = dir.join(MAP_FILE);
        if !file.is_file() {
            continue;
        }
        // The whole map is parsed for its painted size; fine while maps stay small.
        let (name, size) = match read(&dir) {
            Ok(map) => (map.settings.name.clone(), map.painted_size()),
            Err(_) => (dir.file_name().unwrap_or_default().to_string_lossy().into_owned(), None),
        };
        let saved = fs::metadata(&file)
            .and_then(|m| m.modified())
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map_or(0, |d| d.as_millis() as u64);
        maps.push(MapEntry { thumb: png_size(&dir.join(THUMB_FILE)), dir, name, saved, size });
    }
    maps.sort_by(|a, b| b.saved.cmp(&a.saved));
    Ok(maps)
}

/// Width and height from a PNG's header (IHDR is always the first chunk).
fn png_size(path: &Path) -> Option<(u32, u32)> {
    let bytes = fs::read(path).ok()?;
    if bytes.len() < 24 || &bytes[1..4] != b"PNG" {
        return None;
    }
    let be = |i: usize| u32::from_be_bytes(bytes[i..i + 4].try_into().unwrap());
    Some((be(16), be(20)))
}

/// A folder name for `name`: characters Windows forbids removed, never empty.
fn folder_name(name: &str) -> String {
    let clean: String = name.chars().filter(|c| !r#"<>:"/\|?*"#.contains(*c) && !c.is_control()).collect();
    let clean = clean.trim().trim_end_matches('.').trim();
    if clean.is_empty() { "Map".into() } else { clean.into() }
}

/// `<root>/<name>`, or `<name>_2`, `<name>_3`… if taken. `current` counts as free (it is the map's own folder).
pub fn free_dir(root: &Path, name: &str, current: Option<&Path>) -> PathBuf {
    let base = folder_name(name);
    let mut dir = root.join(&base);
    let mut n = 2;
    while dir.exists() && Some(dir.as_path()) != current {
        dir = root.join(format!("{base}_{n}"));
        n += 1;
    }
    dir
}

/// Writes `map` to `<dir>/map.ron` through a temp file.
pub fn write(map: &Map, dir: &Path) -> Result<(), String> {
    let text = ron::ser::to_string_pretty(map, Default::default()).map_err(|e| e.to_string())?;
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let tmp = dir.join(format!("{MAP_FILE}.tmp"));
    fs::write(&tmp, text).map_err(|e| e.to_string())?;
    fs::rename(&tmp, dir.join(MAP_FILE)).map_err(|e| e.to_string())
}

pub fn read(dir: &Path) -> Result<Map, String> {
    let text = fs::read_to_string(dir.join(MAP_FILE)).map_err(|e| e.to_string())?;
    ron::from_str(&text).map_err(|e| e.to_string())
}

/// Moves `dir` to a folder named after `name` (if that differs); returns where it is now.
pub fn follow_name(dir: &Path, name: &str) -> Result<PathBuf, String> {
    let root = dir.parent().ok_or("map folder has no parent")?;
    if dir.file_name().is_some_and(|f| f.to_string_lossy() == folder_name(name)) {
        return Ok(dir.to_path_buf());
    }
    let to = free_dir(root, name, Some(dir));
    if to != dir {
        fs::rename(dir, &to).map_err(|e| e.to_string())?;
    }
    Ok(to)
}

/// Renames a map that is not open: its name and its folder. Returns the new folder.
pub fn rename(dir: &Path, name: &str) -> Result<PathBuf, String> {
    let name = name.trim();
    if name.is_empty() {
        return Err("name can't be empty".into());
    }
    let mut map = read(dir)?;
    map.settings.name = name.into();
    write(&map, dir)?;
    follow_name(dir, name)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn root(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(name);
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn map(name: &str) -> Map {
        let mut map = Map::new(crate::map::test_terrains());
        map.settings.name = name.into();
        map
    }

    #[test]
    fn folder_names_are_safe_and_unique() {
        let root = root("gmkit-test-free-dir");
        assert_eq!(free_dir(&root, " Old: Crypt? ", None), root.join("Old Crypt"));
        assert_eq!(free_dir(&root, "...", None), root.join("Map"));
        fs::create_dir(root.join("Crypt")).unwrap();
        assert_eq!(free_dir(&root, "Crypt", None), root.join("Crypt_2"));
        assert_eq!(free_dir(&root, "Crypt", Some(&root.join("Crypt"))), root.join("Crypt"));
    }

    #[test]
    fn list_reads_names_and_thumbs_and_skips_other_folders() {
        let root = root("gmkit-test-list");
        write(&map("Harbor"), &root.join("a")).unwrap();
        fs::create_dir(root.join("not a map")).unwrap();
        let mut png = vec![0x89, b'P', b'N', b'G', 13, 10, 26, 10, 0, 0, 0, 13, b'I', b'H', b'D', b'R'];
        png.extend(480u32.to_be_bytes());
        png.extend(240u32.to_be_bytes());
        fs::write(root.join("a").join(THUMB_FILE), png).unwrap();
        let maps = list(&root).unwrap();
        assert_eq!(maps.len(), 1);
        assert_eq!(maps[0].name, "Harbor");
        assert_eq!(maps[0].thumb, Some((480, 240)));
        assert_eq!(maps[0].size, None, "nothing painted");
    }

    #[test]
    fn painted_size_spans_chunks_and_negative_coords() {
        let mut m = map("Size");
        m.layers[0].set(crate::map::TileCoord(-3, 5), Some(1));
        m.layers[0].set(crate::map::TileCoord(40, 9), Some(1));
        assert_eq!(m.painted_size(), Some((44, 5)));
    }

    #[test]
    fn rename_moves_the_folder() {
        let root = root("gmkit-test-rename");
        write(&map("Crypt"), &root.join("Crypt")).unwrap();
        let to = rename(&root.join("Crypt"), "Old Crypt").unwrap();
        assert_eq!(to, root.join("Old Crypt"));
        assert_eq!(read(&to).unwrap().settings.name, "Old Crypt");
        assert!(!root.join("Crypt").exists());
    }
}
