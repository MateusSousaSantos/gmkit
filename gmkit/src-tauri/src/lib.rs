mod areas;
mod command;
mod edges;
mod editor;
mod library;
mod map;

use command::Command;
use edges::Edge;
use editor::Editor;
use library::{AssetKind, Library, LibraryEntry};
use map::{AreaId, ChunkCoord, LayerId, LibraryId, Map, TileCoord};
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
fn set_layer_view(view: LayerView, app: AppHandle, state: Shared<Editor>) -> Result<(), String> {
    let mut editor = state.lock().unwrap();
    let layer = editor.map.layer_mut(view.layer).ok_or("unknown layer")?;
    layer.visible = view.visible;
    layer.locked = view.locked;
    emit(&app, EV_LAYER_VIEW, view)
}

#[tauri::command]
fn save_map(dir: PathBuf, state: Shared<Editor>) -> Result<(), String> {
    state.lock().unwrap().save(&dir)
}

#[tauri::command]
fn load_map(dir: PathBuf, app: AppHandle, state: Shared<Editor>) -> Result<(), String> {
    let mut editor = state.lock().unwrap();
    editor.load(&dir)?;
    emit(&app, EV_SNAPSHOT, editor.map.clone())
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
            app.manage(Mutex::new(Editor::new(terrains).with_walls(library.default_walls())));
            app.manage(Mutex::new(library));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            snapshot,
            apply,
            undo,
            redo,
            set_layer_view,
            save_map,
            load_map,
            blocking_edges,
            light_edges,
            detect_area,
            detect_rooms,
            library_list,
            library_import,
            library_read
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
