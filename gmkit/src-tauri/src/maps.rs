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
/// Holds the sessions, beside the maps (design/session.md); no map's folder may have this name.
pub const SESSIONS_DIR: &str = "sessions";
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
    let folders = fs::read_dir(root).map_err(|e| e.to_string())?;
    let mut maps: Vec<_> = folders.flatten().filter_map(|e| entry(&e.path())).collect();
    maps.sort_by(|a, b| b.saved.cmp(&a.saved));
    Ok(maps)
}

/// The map in `dir`, if it holds one.
pub fn entry(dir: &Path) -> Option<MapEntry> {
    entry_and_map(dir).map(|(entry, _)| entry)
}

/// Also the map itself; `None` in its place if the file can't be read.
pub fn entry_and_map(dir: &Path) -> Option<(MapEntry, Option<Map>)> {
    let file = dir.join(MAP_FILE);
    if !file.is_file() {
        return None;
    }
    // The whole map is parsed for its painted size; fine while maps stay small.
    let map = read(dir).ok();
    let (name, size) = match &map {
        Some(map) => (map.settings.name.clone(), map.painted_size()),
        None => (dir.file_name().unwrap_or_default().to_string_lossy().into_owned(), None),
    };
    Some((MapEntry { thumb: png_size(&dir.join(THUMB_FILE)), dir: dir.into(), name, saved: modified(&file), size }, map))
}

/// When a file was last written, in ms since the Unix epoch; 0 if unknown.
pub fn modified(file: &Path) -> u64 {
    let time = fs::metadata(file).and_then(|m| m.modified()).ok();
    time.and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map_or(0, |d| d.as_millis() as u64)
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
    // Windows ignores case in file names.
    let reserved = base.eq_ignore_ascii_case(SESSIONS_DIR);
    while (dir.exists() || (reserved && n == 2)) && Some(dir.as_path()) != current {
        dir = root.join(format!("{base}_{n}"));
        n += 1;
    }
    dir
}

/// Writes `map` to `<dir>/map.ron`.
pub fn write(map: &Map, dir: &Path) -> Result<(), String> {
    write_ron(map, dir, MAP_FILE)
}

/// Writes `value` to `<dir>/<file>` through a temp file.
pub fn write_ron<T: Serialize>(value: &T, dir: &Path, file: &str) -> Result<(), String> {
    let text = ron::ser::to_string_pretty(value, Default::default()).map_err(|e| e.to_string())?;
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let tmp = dir.join(format!("{file}.tmp"));
    fs::write(&tmp, text).map_err(|e| e.to_string())?;
    fs::rename(&tmp, dir.join(file)).map_err(|e| e.to_string())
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

/// Holds the audio and images the open map's points of interest use (design/prepare.md, Files).
const HANDOUTS_DIR: &str = "handouts";
const HANDOUT_TYPES: [&str; 12] = ["pdf", "png", "jpg", "jpeg", "webp", "gif", "mp3", "ogg", "wav", "m4a", "flac", "opus"];

/// A file name with no folder in it.
pub fn plain_file_name(name: &str) -> bool {
    !name.is_empty() && !name.contains(['/', '\\', ':']) && name != "." && name != ".."
}

/// Holds the pictures of the open map's tokens (design/tokens.md).
const CHARACTERS_DIR: &str = "characters";
const PICTURE_TYPES: [&str; 5] = ["png", "jpg", "jpeg", "webp", "gif"];

/// Copies an image, audio file or PDF into the map's `handouts` folder; returns its name there.
pub fn import_handout(dir: &Path, path: &Path) -> Result<String, String> {
    import(&dir.join(HANDOUTS_DIR), path, &HANDOUT_TYPES).ok_or("only images, audio and PDFs can be added")?
}

/// Copies an image into the map's `characters` folder; returns its name there.
pub fn import_character_picture(dir: &Path, path: &Path) -> Result<String, String> {
    import(&dir.join(CHARACTERS_DIR), path, &PICTURE_TYPES).ok_or("a token's picture must be an image")?
}

fn character_picture_path(dir: &Path, name: &str) -> PathBuf {
    dir.join(CHARACTERS_DIR).join(name)
}

/// Copies a character's picture from a map to its session; returns its name there.
pub fn copy_character_picture(from: &Path, to: &Path, name: &str) -> Result<String, String> {
    if !plain_file_name(name) {
        return Err("bad file name".into());
    }
    import_character_picture(to, &character_picture_path(from, name))
}

pub fn read_character_picture(dir: &Path, name: &str) -> Result<Vec<u8>, String> {
    if !plain_file_name(name) {
        return Err("bad file name".into());
    }
    fs::read(character_picture_path(dir, name)).map_err(|e| format!("{name}: {e}"))
}

/// Copies a file into `folder`; returns its name there (`_2`, `_3`… if another file has it; the same file
/// again is reused). `None` if it is not one of `types`.
fn import(folder: &Path, path: &Path, types: &[&str]) -> Option<Result<String, String>> {
    let ext = path.extension().and_then(|e| e.to_str()).unwrap_or_default().to_lowercase();
    types.contains(&ext.as_str()).then(|| copy_in(folder, path, &ext))
}

fn copy_in(folder: &Path, path: &Path, ext: &str) -> Result<String, String> {
    let stem = folder_name(&path.file_stem().unwrap_or_default().to_string_lossy());
    let bytes = fs::read(path).map_err(|e| e.to_string())?;
    fs::create_dir_all(folder).map_err(|e| e.to_string())?;
    let mut name = format!("{stem}.{ext}");
    let mut n = 2;
    while folder.join(&name).exists() {
        if fs::read(folder.join(&name)).is_ok_and(|b| b == bytes) {
            return Ok(name);
        }
        name = format!("{stem}_{n}.{ext}");
        n += 1;
    }
    fs::write(folder.join(&name), bytes).map_err(|e| e.to_string())?;
    Ok(name)
}

/// Where a handout is.
pub fn handout_path(dir: &Path, name: &str) -> Result<PathBuf, String> {
    if !plain_file_name(name) {
        return Err("bad file name".into());
    }
    Ok(dir.join(HANDOUTS_DIR).join(name))
}

pub fn read_handout(dir: &Path, name: &str) -> Result<Vec<u8>, String> {
    fs::read(handout_path(dir, name)?).map_err(|e| format!("{name}: {e}"))
}

/// The Compêndio da Ordem, one for all maps (design/prepare.md, Compêndio).
const COMPENDIUM_FILE: &str = "compendio.pdf";

/// Where it is, once the GM has added it.
pub fn compendium(root: &Path) -> Option<PathBuf> {
    Some(root.join(COMPENDIUM_FILE)).filter(|p| p.is_file())
}

/// Copies a PDF into the maps folder as the compêndio, in place of the one before.
pub fn set_compendium(root: &Path, path: &Path) -> Result<(), String> {
    if !path.extension().is_some_and(|e| e.eq_ignore_ascii_case("pdf")) {
        return Err("the compêndio must be a PDF".into());
    }
    let to = root.join(COMPENDIUM_FILE);
    // Copying a file onto itself would empty it.
    if path.canonicalize().ok() == to.canonicalize().ok() {
        return Ok(());
    }
    fs::copy(path, to).map(|_| ()).map_err(|e| e.to_string())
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
    fn handouts_are_copied_into_the_map() {
        let root = root("gmkit-test-handouts");
        let map = root.join("Crypt");
        let (a, b) = (root.join("a"), root.join("b"));
        fs::create_dir_all(&a).unwrap();
        fs::create_dir_all(&b).unwrap();
        fs::write(a.join("EMF 1.MP3"), "one").unwrap();
        fs::write(b.join("EMF 1.mp3"), "two").unwrap();
        fs::write(a.join("run.exe"), "x").unwrap();
        assert_eq!(import_handout(&map, &a.join("EMF 1.MP3")).unwrap(), "EMF 1.mp3");
        assert_eq!(import_handout(&map, &b.join("EMF 1.mp3")).unwrap(), "EMF 1_2.mp3");
        assert_eq!(import_handout(&map, &a.join("EMF 1.MP3")).unwrap(), "EMF 1.mp3", "same file is reused");
        assert!(import_handout(&map, &a.join("run.exe")).is_err());
        assert_eq!(read_handout(&map, "EMF 1_2.mp3").unwrap(), b"two");
        assert!(read_handout(&map, "../../a/EMF 1.MP3").is_err());
    }

    #[test]
    fn token_pictures_are_images_in_their_own_folder() {
        let root = root("gmkit-test-pictures");
        let map = root.join("Crypt");
        fs::write(root.join("Bruno.PNG"), "a").unwrap();
        fs::write(root.join("a.pdf"), "a").unwrap();
        assert_eq!(import_character_picture(&map, &root.join("Bruno.PNG")).unwrap(), "Bruno.png");
        assert!(import_character_picture(&map, &root.join("a.pdf")).is_err());
        assert_eq!(read_character_picture(&map, "Bruno.png").unwrap(), b"a");
        assert!(read_character_picture(&map, "../../Bruno.PNG").is_err());
        assert!(!map.join("handouts").exists());
    }

    #[test]
    fn compendium_is_one_pdf_for_all_maps() {
        let root = root("gmkit-test-compendium");
        assert_eq!(compendium(&root), None);
        let from = root.join("Livro.PDF");
        fs::write(&from, "a").unwrap();
        set_compendium(&root, &from).unwrap();
        let at = compendium(&root).unwrap();
        set_compendium(&root, &at).unwrap();
        assert_eq!(fs::read(&at).unwrap(), b"a", "picking the copy itself keeps it");
        assert!(set_compendium(&root, &root.join("missing.pdf")).is_err());
        assert!(set_compendium(&root, &root.join("a.png")).is_err());
        assert!(list(&root).unwrap().is_empty(), "not taken for a map");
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
