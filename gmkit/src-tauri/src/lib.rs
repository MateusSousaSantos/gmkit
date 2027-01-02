mod areas;
mod board;
mod command;
mod edges;
mod editor;
mod library;
mod map;
mod maps;
mod session;
mod sessions;
mod sheet;
mod skills;

use command::Command;
use edges::Edge;
use editor::Editor;
use library::{AssetKind, Library, LibraryEntry};
use maps::{MapEntry, Settings};
use map::{AreaId, ChunkCoord, LayerId, LibraryId, Map, TileCoord};
use session::SessionCommand;
use sessions::{OpenSession, SessionEntry, SessionView};
use skills::SkillType;
use std::{collections::BTreeMap, path::PathBuf, sync::Mutex};
use tauri::{AppHandle, Emitter, Manager, State, ipc::Response, path::BaseDirectory};

/// Payload: a `Command` every view applies to its mirror (undo sends the inverse).
const EV_COMMAND: &str = "map:command";
/// Payload: a full `Map`; views drop their mirror and rebuild.
const EV_SNAPSHOT: &str = "map:snapshot";
/// Payload: a `LayerView`; view state that is saved but not undoable.
const EV_LAYER_VIEW: &str = "map:layer-view";

#[derive(Clone, serde::Serialize, serde::Deserialize)]
struct LayerView {
    layer: LayerId,
    visible: bool,
    locked: bool,
}

type Shared<'a, T> = State<'a, Mutex<T>>;

fn emit<T: serde::Serialize + Clone>(app: &AppHandle, event: &str, payload: T) -> Result<(), String> {
    app.emit(event, payload).map_err(|e| e.to_string())
}

#[tauri::command]
fn snapshot(state: Shared<Editor>) -> Map {
    state.lock().unwrap().map.clone()
}

#[tauri::command]
fn apply(cmd: Command, app: AppHandle, state: Shared<Editor>) -> Result<(), String> {
    match state.lock().unwrap().apply(cmd)? {
        Some(cmd) => emit(&app, EV_COMMAND, cmd),
        None => Ok(()),
    }
}

#[tauri::command]
fn undo(app: AppHandle, state: Shared<Editor>) -> Result<(), String> {
    match state.lock().unwrap().undo() {
        Some(cmd) => emit(&app, EV_COMMAND, cmd),
        None => Ok(()),
    }
}

#[tauri::command]
fn redo(app: AppHandle, state: Shared<Editor>) -> Result<(), String> {
    match state.lock().unwrap().redo() {
        Some(cmd) => emit(&app, EV_COMMAND, cmd),
        None => Ok(()),
    }
}

#[tauri::command]
fn forget_history(state: Shared<Editor>) {
    state.lock().unwrap().forget_history();
}

#[tauri::command]
fn set_layer_view(view: LayerView, app: AppHandle, state: Shared<Editor>) -> Result<(), String> {
    let mut editor = state.lock().unwrap();
    let layer = editor.map.layer_mut(view.layer).ok_or("unknown layer")?;
    layer.visible = view.visible;
    layer.locked = view.locked;
    emit(&app, EV_LAYER_VIEW, view)
}

/// App settings and the folder they are saved in (design/home.md).
struct AppSettings {
    config_dir: PathBuf,
    settings: Settings,
}

impl AppSettings {
    fn root(&self) -> Result<&PathBuf, String> {
        self.settings.maps_dir.as_ref().ok_or_else(|| "no maps folder chosen".into())
    }

    /// `dir` if it is a map folder in the maps folder or in one of its sessions; guards file actions.
    fn map_dir(&self, dir: &std::path::Path) -> Result<PathBuf, String> {
        let root = self.root()?;
        let ours = dir.parent() == Some(root.as_path()) || sessions::session_of(dir).is_some_and(|s| self.session_dir(s).is_ok());
        if !ours || !dir.join(maps::MAP_FILE).is_file() {
            return Err("not a map in the maps folder".into());
        }
        Ok(dir.to_path_buf())
    }

    /// `dir` if it is a session in the maps folder.
    fn session_dir(&self, dir: &std::path::Path) -> Result<PathBuf, String> {
        let folder = self.root()?.join(maps::SESSIONS_DIR);
        if dir.parent() != Some(folder.as_path()) || !sessions::is_session(dir) {
            return Err("not a session in the maps folder".into());
        }
        Ok(dir.to_path_buf())
    }
}

#[tauri::command]
fn maps_dir(settings: Shared<AppSettings>) -> Option<PathBuf> {
    settings.lock().unwrap().settings.maps_dir.clone()
}

#[tauri::command]
fn set_maps_dir(dir: PathBuf, settings: Shared<AppSettings>) -> Result<(), String> {
    if !dir.is_dir() {
        return Err("not a folder".into());
    }
    let mut s = settings.lock().unwrap();
    s.settings.maps_dir = Some(dir);
    s.settings.save(&s.config_dir)
}

#[tauri::command]
fn list_maps(settings: Shared<AppSettings>) -> Result<Vec<MapEntry>, String> {
    maps::list(settings.lock().unwrap().root()?)
}

/// Starts a new map in its own folder and opens it; returns the folder.
#[tauri::command]
fn new_map(name: String, app: AppHandle, settings: Shared<AppSettings>, state: Shared<Editor>) -> Result<PathBuf, String> {
    let root = settings.lock().unwrap().root()?.clone();
    let mut editor = state.lock().unwrap();
    let dir = editor.create(&root, &name)?;
    emit(&app, EV_SNAPSHOT, editor.map.clone())?;
    Ok(dir)
}

/// Saves the open map to its folder; returns the folder (it follows the map's name).
#[tauri::command]
fn save_map(state: Shared<Editor>) -> Result<PathBuf, String> {
    let mut editor = state.lock().unwrap();
    let from = editor.dir.clone();
    let dir = editor.save_own()?;
    if let Some(from) = from {
        sessions::map_moved(&from, &dir)?;
    }
    sessions::keep_characters(&dir, &editor.map.characters)?;
    Ok(dir)
}

/// Writes the open map's `thumb.png` from the raw request body; an empty body removes it.
#[tauri::command]
fn save_thumbnail(request: tauri::ipc::Request<'_>, state: Shared<Editor>) -> Result<(), String> {
    let tauri::ipc::InvokeBody::Raw(png) = request.body() else {
        return Err("expected raw PNG bytes".into());
    };
    let dir = state.lock().unwrap().dir.clone().ok_or("no map is open")?;
    let path = dir.join(maps::THUMB_FILE);
    if png.is_empty() {
        if path.exists() {
            std::fs::remove_file(&path).map_err(|e| e.to_string())?;
        }
        return Ok(());
    }
    std::fs::write(path, png).map_err(|e| e.to_string())
}

#[tauri::command]
fn read_thumbnail(dir: PathBuf, settings: Shared<AppSettings>) -> Result<Response, String> {
    let dir = settings.lock().unwrap().map_dir(&dir)?;
    std::fs::read(dir.join(maps::THUMB_FILE)).map(Response::new).map_err(|e| e.to_string())
}

#[tauri::command]
fn load_map(dir: PathBuf, app: AppHandle, settings: Shared<AppSettings>, state: Shared<Editor>) -> Result<(), String> {
    let dir = settings.lock().unwrap().map_dir(&dir)?;
    let mut editor = state.lock().unwrap();
    let cast = sessions::cast(&dir)?;
    editor.load(&dir)?;
    if let Some(cast) = cast {
        editor.map.characters = cast;
    }
    emit(&app, EV_SNAPSHOT, editor.map.clone())
}

#[tauri::command]
fn rename_map(dir: PathBuf, name: String, settings: Shared<AppSettings>) -> Result<PathBuf, String> {
    let dir = settings.lock().unwrap().map_dir(&dir)?;
    let to = maps::rename(&dir, &name)?;
    sessions::map_moved(&dir, &to)?;
    Ok(to)
}

/// Moves a map's folder to the OS trash.
#[tauri::command]
fn delete_map(dir: PathBuf, settings: Shared<AppSettings>) -> Result<(), String> {
    let dir = settings.lock().unwrap().map_dir(&dir)?;
    trash::delete(&dir).map_err(|e| e.to_string())
}

#[tauri::command]
fn list_sessions(settings: Shared<AppSettings>) -> Result<Vec<SessionEntry>, String> {
    sessions::list(settings.lock().unwrap().root()?)
}

/// Makes an empty session; returns its folder.
#[tauri::command]
fn new_session(name: String, settings: Shared<AppSettings>) -> Result<PathBuf, String> {
    sessions::create(settings.lock().unwrap().root()?, &name)
}

/// Opens a session for its own screen. Its undo history starts empty.
#[tauri::command]
fn open_session(dir: PathBuf, settings: Shared<AppSettings>, open: Shared<Option<OpenSession>>) -> Result<SessionView, String> {
    let dir = settings.lock().unwrap().session_dir(&dir)?;
    let (session, view) = OpenSession::open(&dir)?;
    *open.lock().unwrap() = Some(session);
    Ok(view)
}

const NO_SESSION: &str = "no session is open";

/// Applies edits to the open session as one step and saves it; returns what changed.
#[tauri::command]
fn apply_session(commands: Vec<SessionCommand>, open: Shared<Option<OpenSession>>) -> Result<Vec<SessionCommand>, String> {
    open.lock().unwrap().as_mut().ok_or(NO_SESSION)?.apply(commands)
}

#[tauri::command]
fn undo_session(open: Shared<Option<OpenSession>>) -> Result<Vec<SessionCommand>, String> {
    open.lock().unwrap().as_mut().ok_or(NO_SESSION)?.undo()
}

#[tauri::command]
fn redo_session(open: Shared<Option<OpenSession>>) -> Result<Vec<SessionCommand>, String> {
    open.lock().unwrap().as_mut().ok_or(NO_SESSION)?.redo()
}

/// The open session's folder, or that of one of its maps.
fn session_folder(map: Option<u32>, open: &Shared<Option<OpenSession>>) -> Result<PathBuf, String> {
    let dir = open.lock().unwrap().as_ref().ok_or(NO_SESSION)?.dir.clone();
    map.map_or(Ok(dir.clone()), |id| sessions::map_dir(&dir, id))
}

/// Copies a file into the open session as a handout of its own; returns its name there.
#[tauri::command]
fn import_session_handout(path: PathBuf, open: Shared<Option<OpenSession>>) -> Result<String, String> {
    maps::import_handout(&session_folder(None, &open)?, &path)
}

/// A handout of the open session, or of one of its maps.
#[tauri::command]
fn read_session_handout(map: Option<u32>, name: String, open: Shared<Option<OpenSession>>) -> Result<Response, String> {
    maps::read_handout(&session_folder(map, &open)?, &name).map(Response::new)
}

#[tauri::command]
fn open_session_handout(map: Option<u32>, name: String, open: Shared<Option<OpenSession>>) -> Result<(), String> {
    show_pdf(&session_folder(map, &open)?, &name)
}

/// Copies an image into the open session as a character's picture; returns its name there.
#[tauri::command]
fn import_session_picture(path: PathBuf, open: Shared<Option<OpenSession>>) -> Result<String, String> {
    maps::import_character_picture(&session_folder(None, &open)?, &path)
}

#[tauri::command]
fn read_session_picture(name: String, open: Shared<Option<OpenSession>>) -> Result<Response, String> {
    maps::read_character_picture(&session_folder(None, &open)?, &name).map(Response::new)
}

#[tauri::command]
fn rename_session(dir: PathBuf, name: String, settings: Shared<AppSettings>) -> Result<PathBuf, String> {
    sessions::rename(&settings.lock().unwrap().session_dir(&dir)?, &name)
}

/// Moves a session's folder, with its copies of maps, to the OS trash.
#[tauri::command]
fn delete_session(dir: PathBuf, settings: Shared<AppSettings>) -> Result<(), String> {
    let dir = settings.lock().unwrap().session_dir(&dir)?;
    trash::delete(&dir).map_err(|e| e.to_string())
}

/// Copies a map into a session; returns its id there.
#[tauri::command]
fn add_session_map(dir: PathBuf, map: PathBuf, settings: Shared<AppSettings>) -> Result<u32, String> {
    let (dir, map) = {
        let settings = settings.lock().unwrap();
        (settings.session_dir(&dir)?, settings.map_dir(&map)?)
    };
    sessions::add_map(&dir, &map)
}

/// Moves a session's copy of a map to the OS trash.
#[tauri::command]
fn remove_session_map(dir: PathBuf, id: u32, settings: Shared<AppSettings>) -> Result<(), String> {
    let dir = settings.lock().unwrap().session_dir(&dir)?;
    let map = sessions::map_dir(&dir, id)?;
    if map.exists() {
        trash::delete(&map).map_err(|e| e.to_string())?;
    }
    sessions::forget_map(&dir, id)
}

/// The skill list shared by every map in the maps folder (design/prepare.md).
#[tauri::command]
fn skills(settings: Shared<AppSettings>) -> Result<Vec<SkillType>, String> {
    skills::read(settings.lock().unwrap().root()?)
}

/// Saves the skill list; returns it as saved.
#[tauri::command]
fn set_skills(list: Vec<SkillType>, settings: Shared<AppSettings>) -> Result<Vec<SkillType>, String> {
    skills::write(settings.lock().unwrap().root()?, list)
}

/// Whether the Compêndio da Ordem was added (design/prepare.md, Compêndio).
#[tauri::command]
fn has_compendium(settings: Shared<AppSettings>) -> Result<bool, String> {
    Ok(maps::compendium(settings.lock().unwrap().root()?).is_some())
}

#[tauri::command]
fn set_compendium(path: PathBuf, settings: Shared<AppSettings>) -> Result<(), String> {
    maps::set_compendium(settings.lock().unwrap().root()?, &path)
}

/// Shows it in the system's PDF reader.
#[tauri::command]
fn open_compendium(settings: Shared<AppSettings>) -> Result<(), String> {
    let file = maps::compendium(settings.lock().unwrap().root()?).ok_or("the compêndio was not added yet")?;
    tauri_plugin_opener::open_path(file, None::<&str>).map_err(|e| e.to_string())
}

/// Copies an image, audio file or PDF into the open map's folder; returns its name there.
#[tauri::command]
fn import_handout(path: PathBuf, state: Shared<Editor>) -> Result<String, String> {
    let dir = state.lock().unwrap().dir.clone().ok_or("no map is open")?;
    maps::import_handout(&dir, &path)
}

#[tauri::command]
fn read_handout(name: String, state: Shared<Editor>) -> Result<Response, String> {
    let dir = state.lock().unwrap().dir.clone().ok_or("no map is open")?;
    maps::read_handout(&dir, &name).map(Response::new)
}

/// Copies an image into the open map's folder as a token's picture; returns its name there (design/tokens.md).
#[tauri::command]
fn import_character_picture(path: PathBuf, state: Shared<Editor>) -> Result<String, String> {
    let dir = state.lock().unwrap().dir.clone().ok_or("no map is open")?;
    maps::import_character_picture(sessions::pictures_home(&dir), &path)
}

#[tauri::command]
fn read_character_picture(name: String, state: Shared<Editor>) -> Result<Response, String> {
    let dir = state.lock().unwrap().dir.clone().ok_or("no map is open")?;
    maps::read_character_picture(sessions::pictures_home(&dir), &name).map(Response::new)
}

#[tauri::command]
fn open_handout(name: String, state: Shared<Editor>) -> Result<(), String> {
    let dir = state.lock().unwrap().dir.clone().ok_or("no map is open")?;
    show_pdf(&dir, &name)
}

/// Shows a handout in the system's own app: PDFs have no view here. Never runs anything, whatever a map links to.
fn show_pdf(dir: &std::path::Path, name: &str) -> Result<(), String> {
    if !name.to_lowercase().ends_with(".pdf") {
        return Err("only PDFs open outside".into());
    }
    let file = maps::handout_path(dir, name)?;
    if !file.is_file() {
        return Err(format!("{name} is missing from the handouts folder"));
    }
    tauri_plugin_opener::open_path(file, None::<&str>).map_err(|e| e.to_string())
}

#[tauri::command]
fn blocking_edges(min: ChunkCoord, max: ChunkCoord, state: Shared<Editor>) -> Vec<Edge> {
    edges::blocking_edges(&state.lock().unwrap().map, min, max)
}

/// Segments that stop light, per owning chunk (design/lighting.md).
#[tauri::command]
fn light_edges(min: ChunkCoord, max: ChunkCoord, state: Shared<Editor>) -> Vec<(ChunkCoord, Vec<edges::Seg>)> {
    edges::light_edges(&state.lock().unwrap().map, min, max)
}

/// Sun shadow casters per owning chunk (design/lighting.md, Sun).
#[tauri::command]
fn sun_shadows(min: ChunkCoord, max: ChunkCoord, state: Shared<Editor>) -> Vec<(ChunkCoord, edges::SunShadows)> {
    edges::sun_shadows(&state.lock().unwrap().map, min, max)
}

/// Adds the room enclosed around `cell` to `area`, or to a new area; returns the area's id
/// (design/areas.md).
#[tauri::command]
fn detect_area(cell: TileCoord, area: Option<AreaId>, app: AppHandle, state: Shared<Editor>) -> Result<AreaId, String> {
    let mut editor = state.lock().unwrap();
    let cells = areas::room_at(&editor.map, cell, area)?;
    let (cmd, id) = areas::fill_command(&editor.map, cells, area);
    if let Some(cmd) = editor.apply(cmd)? {
        emit(&app, EV_COMMAND, cmd)?;
    }
    Ok(id)
}

/// Adds an area for every enclosed room not in one yet; returns how many.
#[tauri::command]
fn detect_rooms(app: AppHandle, state: Shared<Editor>) -> Result<usize, String> {
    let mut editor = state.lock().unwrap();
    let rooms = areas::rooms(&editor.map);
    let count = rooms.len();
    if count > 0 {
        let cmd = areas::rooms_command(&editor.map, areas::buildings(rooms));
        if let Some(cmd) = editor.apply(cmd)? {
            emit(&app, EV_COMMAND, cmd)?;
        }
    }
    Ok(count)
}

/// Moves every piece of `area` but the largest to a new area (design/areas.md, Editor: Split);
/// resolves to how many areas were added.
#[tauri::command]
fn split_area(area: AreaId, app: AppHandle, state: Shared<Editor>) -> Result<usize, String> {
    let mut editor = state.lock().unwrap();
    let Some(cmd) = areas::split_command(&editor.map, area)? else { return Ok(0) };
    let added = match &cmd {
        Command::Batch { commands } => commands.len() / 2,
        _ => 0,
    };
    if let Some(cmd) = editor.apply(cmd)? {
        emit(&app, EV_COMMAND, cmd)?;
    }
    Ok(added)
}

#[tauri::command]
fn library_list(lib: Shared<Library>) -> BTreeMap<LibraryId, LibraryEntry> {
    lib.lock().unwrap().entries()
}

#[tauri::command]
fn library_import(path: PathBuf, kind: AssetKind, lib: Shared<Library>) -> Result<LibraryId, String> {
    lib.lock().unwrap().import(&path, kind)
}

#[tauri::command]
fn library_read(id: String, lib: Shared<Library>) -> Result<Response, String> {
    lib.lock().unwrap().read(&id).map(Response::new)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let builtin = app.path().resolve("library", BaseDirectory::Resource)?;
            let library = Library::open(app.path().app_data_dir()?.join("library"), &builtin)?;
            let terrains = library.default_terrains();
            if terrains.is_empty() {
                return Err("no terrains: add entries to src-tauri/library/terrain/terrains.json".into());
            }
            let editor = Editor::new(terrains)
                .with_walls(library.default_walls())
                .with_openings(library.default_openings())
                .with_plants(library.default_grass(), library.default_trees());
            app.manage(Mutex::new(editor));
            app.manage(Mutex::new(library));
            app.manage(Mutex::new(None::<OpenSession>));
            let config_dir = app.path().app_config_dir()?;
            let settings = Settings::load(&config_dir);
            app.manage(Mutex::new(AppSettings { config_dir, settings }));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            snapshot,
            apply,
            undo,
            redo,
            forget_history,
            set_layer_view,
            maps_dir,
            set_maps_dir,
            list_maps,
            new_map,
            save_map,
            save_thumbnail,
            read_thumbnail,
            load_map,
            rename_map,
            delete_map,
            list_sessions,
            new_session,
            open_session,
            apply_session,
            undo_session,
            redo_session,
            import_session_handout,
            read_session_handout,
            open_session_handout,
            import_session_picture,
            read_session_picture,
            rename_session,
            delete_session,
            add_session_map,
            remove_session_map,
            skills,
            set_skills,
            has_compendium,
            set_compendium,
            open_compendium,
            import_handout,
            read_handout,
            open_handout,
            import_character_picture,
            read_character_picture,
            blocking_edges,
            light_edges,
            sun_shadows,
            detect_area,
            detect_rooms,
            split_area,
            library_list,
            library_import,
            library_read
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
