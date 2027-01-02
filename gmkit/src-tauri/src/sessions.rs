//! Sessions: games, each with its own copies of maps (design/session.md).

use crate::board::Board;
use crate::map::{Area, Character, Handout, MapObject, SessionMapId};
use crate::maps::{self, MapEntry};
use crate::session::{Session, SessionCardOf, SessionCommand};
use serde::Serialize;
use std::{
    fs,
    path::{Path, PathBuf},
};

const SESSION_FILE: &str = "session.ron";
/// Holds the session's map folders.
const MAPS_DIR: &str = "maps";

/// A session as Home and its own screen show it.
#[derive(Debug, Serialize)]
pub struct SessionEntry {
    pub dir: PathBuf,
    pub name: String,
    /// Last change to it or to one of its maps, in ms since the Unix epoch.
    pub saved: u64,
    pub maps: Vec<SessionMapEntry>,
}

#[derive(Debug, Serialize)]
pub struct SessionMapEntry {
    pub id: SessionMapId,
    #[serde(flatten)]
    pub map: MapEntry,
}

/// A session as its own screen shows it: all of it, and what the maps can bring to its board.
#[derive(Debug, Serialize)]
pub struct SessionView {
    #[serde(flatten)]
    entry: SessionEntry,
    characters: Vec<Character>,
    handouts: Vec<Handout>,
    board: Board<SessionCardOf>,
    /// One for each of the entry's maps.
    plans: Vec<Plan>,
}

/// What was prepared in a map (design/prepare.md).
#[derive(Debug, Default, Serialize)]
struct Plan {
    areas: Vec<Area>,
    /// Objects with a point part.
    points: Vec<MapObject>,
    handouts: Vec<Handout>,
    board: Board,
}

/// The session on screen and its undo history. Saved after every change.
pub struct OpenSession {
    pub dir: PathBuf,
    session: Session,
    undo: Vec<Vec<SessionCommand>>,
    redo: Vec<Vec<SessionCommand>>,
}

impl OpenSession {
    /// Reads a session from its folder. Characters a map still has of its own move in first.
    pub fn open(dir: &Path) -> Result<(Self, SessionView), String> {
        let mut session = read(dir)?;
        let (mut maps, mut plans) = (Vec::new(), Vec::new());
        for m in session.maps.clone() {
            let map_dir = dir.join(MAPS_DIR).join(&m.dir);
            let Some((map_entry, map)) = maps::entry_and_map(&map_dir) else { continue };
            maps.push(SessionMapEntry { id: m.id, map: map_entry });
            let Some(mut map) = map else {
                plans.push(Plan::default());
                continue;
            };
            if !map.characters.is_empty() {
                session.move_in(&mut map, m.id, |file| maps::copy_character_picture(&map_dir, dir, file).ok());
                // The session first: if the second fails, someone is there twice rather than gone.
                write(&session, dir)?;
                maps::write(&map, &map_dir)?;
            }
            let points = map.layers.into_iter().flat_map(|l| l.objects).filter(|o| o.point.is_some()).collect();
            plans.push(Plan { areas: map.areas, points, handouts: map.handouts, board: map.board });
        }
        let entry = SessionEntry { dir: dir.into(), name: session.name.clone(), saved: maps::modified(&dir.join(SESSION_FILE)), maps };
        let view = SessionView { entry, characters: session.characters.clone(), handouts: session.handouts.clone(), board: session.board.clone(), plans };
        Ok((Self { dir: dir.into(), session, undo: Vec::new(), redo: Vec::new() }, view))
    }

    /// Applies edits as one undo step and saves; returns what changed, for the view.
    pub fn apply(&mut self, commands: Vec<SessionCommand>) -> Result<Vec<SessionCommand>, String> {
        let mut next = self.session.clone();
        let done = next.edit(commands)?;
        if !done.is_empty() {
            self.save(next)?;
            self.undo.push(done.clone());
            self.redo.clear();
        }
        Ok(done)
    }

    pub fn undo(&mut self) -> Result<Vec<SessionCommand>, String> {
        let Some(step) = self.undo.last() else { return Ok(Vec::new()) };
        let back: Vec<_> = step.iter().rev().cloned().map(SessionCommand::inverse).collect();
        self.replay(&back)?;
        self.redo.extend(self.undo.pop());
        Ok(back)
    }

    pub fn redo(&mut self) -> Result<Vec<SessionCommand>, String> {
        let Some(step) = self.redo.last().cloned() else { return Ok(Vec::new()) };
        self.replay(&step)?;
        self.undo.extend(self.redo.pop());
        Ok(step)
    }

    fn replay(&mut self, step: &[SessionCommand]) -> Result<(), String> {
        let mut next = self.session.clone();
        step.iter().for_each(|c| c.apply(&mut next));
        self.save(next)
    }

    /// The change counts only once it is on disk.
    fn save(&mut self, next: Session) -> Result<(), String> {
        write(&next, &self.dir)?;
        self.session = next;
        Ok(())
    }
}

/// The session's characters for one of its maps, by the map's folder; `None` for a map of the gallery.
pub fn cast(map: &Path) -> Result<Option<Vec<Character>>, String> {
    let Some(dir) = session_of(map) else { return Ok(None) };
    let session = read(dir)?;
    let id = id_of(&session, map)?;
    Ok(Some(session.cast(id)))
}

/// Saves the characters of an open map to its session, if it is in one.
pub fn keep_characters(map: &Path, cast: &[Character]) -> Result<(), String> {
    let Some(dir) = session_of(map) else { return Ok(()) };
    let mut session = read(dir)?;
    let id = id_of(&session, map)?;
    session.keep(id, cast);
    write(&session, dir)
}

/// Where the characters of a map have their pictures: in its session, if it is in one.
pub fn pictures_home(map: &Path) -> &Path {
    session_of(map).unwrap_or(map)
}

fn id_of(session: &Session, map: &Path) -> Result<SessionMapId, String> {
    let folder = folder_of(map);
    session.maps.iter().find(|m| m.dir == folder).map(|m| m.id).ok_or_else(|| "the map is not in its session's list".into())
}

/// Every session in the maps folder, last changed first.
pub fn list(root: &Path) -> Result<Vec<SessionEntry>, String> {
    let folder = root.join(maps::SESSIONS_DIR);
    if !folder.is_dir() {
        return Ok(Vec::new());
    }
    let mut sessions: Vec<_> = fs::read_dir(folder)
        .map_err(|e| e.to_string())?
        .flatten()
        .map(|e| e.path())
        .filter(|dir| dir.join(SESSION_FILE).is_file())
        .map(|dir| {
            // One that can't be read still shows, by its folder's name; opening it says what is wrong.
            entry(&dir).unwrap_or_else(|_| SessionEntry {
                name: dir.file_name().unwrap_or_default().to_string_lossy().into_owned(),
                saved: maps::modified(&dir.join(SESSION_FILE)),
                maps: Vec::new(),
                dir,
            })
        })
        .collect();
    sessions.sort_by(|a, b| b.saved.cmp(&a.saved));
    Ok(sessions)
}

/// One session. A map whose folder is gone is left out.
pub fn entry(dir: &Path) -> Result<SessionEntry, String> {
    let session = read(dir)?;
    let maps: Vec<_> = session
        .maps
        .iter()
        .filter_map(|m| Some(SessionMapEntry { id: m.id, map: maps::entry(&dir.join(MAPS_DIR).join(&m.dir))? }))
        .collect();
    let saved = maps.iter().map(|m| m.map.saved).fold(maps::modified(&dir.join(SESSION_FILE)), u64::max);
    Ok(SessionEntry { dir: dir.into(), name: session.name, saved, maps })
}

/// Makes an empty session; returns its folder.
pub fn create(root: &Path, name: &str) -> Result<PathBuf, String> {
    let name = name.trim();
    if name.is_empty() {
        return Err("name can't be empty".into());
    }
    let folder = root.join(maps::SESSIONS_DIR);
    if folder.join(maps::MAP_FILE).exists() {
        return Err("a map uses the folder named sessions: rename that map first".into());
    }
    let dir = maps::free_dir(&folder, name, None);
    write(&Session { name: name.into(), ..Session::default() }, &dir)?;
    Ok(dir)
}

/// Changes its name and its folder's; returns the new folder.
pub fn rename(dir: &Path, name: &str) -> Result<PathBuf, String> {
    let name = name.trim();
    if name.is_empty() {
        return Err("name can't be empty".into());
    }
    let mut session = read(dir)?;
    session.name = name.into();
    write(&session, dir)?;
    maps::follow_name(dir, name)
}

/// Copies the map in `from` into the session; returns its id there.
pub fn add_map(dir: &Path, from: &Path) -> Result<SessionMapId, String> {
    let mut session = read(dir)?;
    let name = maps::read(from)?.settings.name;
    let to = maps::free_dir(&dir.join(MAPS_DIR), &name, None);
    if let Err(e) = copy_folder(from, &to) {
        // Half a map is worse than none.
        let _ = fs::remove_dir_all(&to);
        return Err(e.to_string());
    }
    let id = session.add_map(folder_of(&to));
    write(&session, dir)?;
    Ok(id)
}

/// Where a map of the session is.
pub fn map_dir(dir: &Path, id: SessionMapId) -> Result<PathBuf, String> {
    let session = read(dir)?;
    let map = session.maps.iter().find(|m| m.id == id).ok_or("no such map in the session")?;
    Ok(dir.join(MAPS_DIR).join(&map.dir))
}

/// Takes a map off the session's list. Its folder is the caller's to remove.
pub fn forget_map(dir: &Path, id: SessionMapId) -> Result<(), String> {
    let mut session = read(dir)?;
    session.forget_map(id);
    write(&session, dir)
}

/// The session a map folder belongs to; `None` for a map of the gallery.
pub fn session_of(map: &Path) -> Option<&Path> {
    let maps = map.parent()?;
    let session = maps.parent()?;
    (maps.file_name()? == MAPS_DIR && is_session(session)).then_some(session)
}

/// Whether `dir` is a session of some maps folder.
pub fn is_session(dir: &Path) -> bool {
    dir.parent().and_then(Path::file_name).is_some_and(|f| f == maps::SESSIONS_DIR) && dir.join(SESSION_FILE).is_file()
}

/// Keeps a session's list right after one of its maps' folders followed a new name.
pub fn map_moved(from: &Path, to: &Path) -> Result<(), String> {
    let Some(dir) = session_of(to).filter(|_| from != to) else { return Ok(()) };
    let mut session = read(dir)?;
    let old = folder_of(from);
    for map in &mut session.maps {
        if map.dir == old {
            map.dir = folder_of(to);
        }
    }
    write(&session, dir)
}

fn folder_of(dir: &Path) -> String {
    dir.file_name().unwrap_or_default().to_string_lossy().into_owned()
}

fn read(dir: &Path) -> Result<Session, String> {
    let text = fs::read_to_string(dir.join(SESSION_FILE)).map_err(|e| e.to_string())?;
    ron::from_str(&text).map_err(|e| format!("{SESSION_FILE}: {e}"))
}

fn write(session: &Session, dir: &Path) -> Result<(), String> {
    maps::write_ron(session, dir, SESSION_FILE)
}

fn copy_folder(from: &Path, to: &Path) -> std::io::Result<()> {
    fs::create_dir_all(to)?;
    for entry in fs::read_dir(from)? {
        let entry = entry?;
        let to = to.join(entry.file_name());
        if entry.file_type()?.is_dir() {
            copy_folder(&entry.path(), &to)?;
        } else {
            fs::copy(entry.path(), to)?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::map::Map;

    fn root(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(name);
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn save_map(name: &str, dir: &Path) {
        let mut map = Map::new(crate::map::test_terrains());
        map.settings.name = name.into();
        maps::write(&map, dir).unwrap();
    }

    #[test]
    fn a_map_is_copied_in_with_its_files() {
        let root = root("gmkit-test-session-add");
        let casa = root.join("Casa");
        save_map("Casa", &casa);
        fs::create_dir(casa.join("handouts")).unwrap();
        fs::write(casa.join("handouts/carta.png"), "a").unwrap();
        assert!(list(&root).unwrap().is_empty(), "no sessions folder yet");

        let dir = create(&root, " Natal: Bruno ").unwrap();
        assert_eq!(dir, root.join("sessions/Natal Bruno"));
        assert_eq!(add_map(&dir, &casa).unwrap(), 0);
        assert_eq!(add_map(&dir, &casa).unwrap(), 1, "the same map twice");

        let s = entry(&dir).unwrap();
        assert_eq!(s.name, "Natal: Bruno");
        assert_eq!(s.maps[1].map.dir, dir.join("maps/Casa_2"));
        assert_eq!(fs::read(s.maps[0].map.dir.join("handouts/carta.png")).unwrap(), b"a");
        maps::rename(&s.maps[0].map.dir, "Depois").unwrap();
        assert_eq!(maps::read(&casa).unwrap().settings.name, "Casa", "the gallery's map is untouched");
        assert_eq!(maps::list(&root).unwrap().len(), 1, "copies are not in the gallery");
        assert_eq!(list(&root).unwrap().len(), 1);
    }

    #[test]
    fn the_list_follows_renamed_and_missing_maps() {
        let root = root("gmkit-test-session-move");
        save_map("Casa", &root.join("Casa"));
        save_map("Igreja", &root.join("Igreja"));
        let dir = create(&root, "Natal").unwrap();
        add_map(&dir, &root.join("Casa")).unwrap();
        add_map(&dir, &root.join("Igreja")).unwrap();

        let from = map_dir(&dir, 0).unwrap();
        let to = maps::rename(&from, "Casa velha").unwrap();
        map_moved(&from, &to).unwrap();
        assert_eq!(entry(&dir).unwrap().maps[0].map.name, "Casa velha");
        assert_eq!(session_of(&to), Some(dir.as_path()));
        assert_eq!(session_of(&root.join("Casa")), None);

        fs::remove_dir_all(map_dir(&dir, 1).unwrap()).unwrap();
        assert_eq!(entry(&dir).unwrap().maps.len(), 1, "deleted in Explorer");
        forget_map(&dir, 1).unwrap();
        assert!(map_dir(&dir, 1).is_err());

        let renamed = rename(&dir, "Páscoa").unwrap();
        assert_eq!(renamed, root.join("sessions/Páscoa"));
        assert_eq!(entry(&renamed).unwrap().maps.len(), 1);
    }

    #[test]
    fn an_open_session_saves_each_step_and_undoes_it() {
        use crate::map::{CharacterKind, Picture};
        let root = root("gmkit-test-session-open");
        let casa = root.join("Casa");
        let mut map = Map::new(crate::map::test_terrains());
        map.settings.name = "Casa".into();
        let picture = Picture { file: "b.png".into(), center: (0.5, 0.5), zoom: 1.0, border: true };
        let bruno = Character { id: 7, name: "Bruno".into(), kind: CharacterKind::Npc, role: String::new(), picture: Some(picture), color: 0, size: 1.0, at: Some((1.0, 2.0)), hidden: false, description: String::new(), notes: String::new(), light: None, particles: None, on: None, sheet: None };
        map.characters.push(bruno);
        maps::write(&map, &casa).unwrap();
        fs::create_dir(casa.join("characters")).unwrap();
        fs::write(casa.join("characters/b.png"), "b").unwrap();
        let dir = create(&root, "Natal").unwrap();
        add_map(&dir, &casa).unwrap();

        let (mut open, view) = OpenSession::open(&dir).unwrap();
        let bruno = view.characters[0].clone();
        assert_eq!((bruno.id, bruno.on), (1, Some(0)));
        assert_eq!(maps::read_character_picture(&dir, "b.png").unwrap(), b"b");
        let copy = map_dir(&dir, 0).unwrap();
        assert!(maps::read(&copy).unwrap().characters.is_empty());
        assert_eq!(maps::read(&casa).unwrap().characters.len(), 1, "the gallery's map keeps its own");
        assert_eq!(pictures_home(&copy), dir);

        let edit = SessionCommand::EditCharacter { old: Some(bruno.clone()), new: Some(Character { name: "Zé".into(), ..bruno }) };
        assert_eq!(open.apply(vec![edit]).unwrap().len(), 1);
        assert_eq!(read(&dir).unwrap().characters[0].name, "Zé");
        open.undo().unwrap();
        assert_eq!(read(&dir).unwrap().characters[0].name, "Bruno");
        open.redo().unwrap();
        assert!(open.redo().unwrap().is_empty());

        let mut there = cast(&copy).unwrap().unwrap();
        there[0].at = None;
        keep_characters(&copy, &there).unwrap();
        assert_eq!((read(&dir).unwrap().characters[0].on, cast(&casa).unwrap()), (None, None));
    }

    #[test]
    fn a_broken_session_still_shows() {
        let root = root("gmkit-test-session-broken");
        let dir = create(&root, "Natal").unwrap();
        fs::write(dir.join(SESSION_FILE), "oops").unwrap();
        let sessions = list(&root).unwrap();
        assert_eq!((sessions.len(), sessions[0].name.as_str()), (1, "Natal"));
        assert!(entry(&dir).is_err());
    }

    #[test]
    fn no_map_takes_the_sessions_folder() {
        let root = root("gmkit-test-session-name");
        assert_eq!(maps::free_dir(&root, "Sessions", None), root.join("Sessions_2"));
        create(&root, "sessions").unwrap();
        assert!(root.join("sessions/sessions_2").is_dir());
    }
}
