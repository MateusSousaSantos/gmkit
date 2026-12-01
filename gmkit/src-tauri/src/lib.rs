mod command;
mod editor;
mod map;

use command::Command;
use editor::Editor;
use map::Map;
use std::{path::PathBuf, sync::Mutex};
use tauri::{AppHandle, Emitter, State};

/// Payload: a `Command` every view applies to its mirror (undo sends the inverse).
const EV_COMMAND: &str = "map:command";
/// Payload: a full `Map`; views drop their mirror and rebuild.
const EV_SNAPSHOT: &str = "map:snapshot";

type Shared<'a> = State<'a, Mutex<Editor>>;

fn emit<T: serde::Serialize + Clone>(app: &AppHandle, event: &str, payload: T) -> Result<(), String> {
    app.emit(event, payload).map_err(|e| e.to_string())
}

#[tauri::command]
fn snapshot(state: Shared) -> Map {
    state.lock().unwrap().map.clone()
}

#[tauri::command]
fn apply(cmd: Command, app: AppHandle, state: Shared) -> Result<(), String> {
    match state.lock().unwrap().apply(cmd)? {
        Some(cmd) => emit(&app, EV_COMMAND, cmd),
        None => Ok(()),
    }
}

#[tauri::command]
fn undo(app: AppHandle, state: Shared) -> Result<(), String> {
    match state.lock().unwrap().undo() {
        Some(cmd) => emit(&app, EV_COMMAND, cmd),
        None => Ok(()),
    }
}

#[tauri::command]
fn redo(app: AppHandle, state: Shared) -> Result<(), String> {
    match state.lock().unwrap().redo() {
        Some(cmd) => emit(&app, EV_COMMAND, cmd),
        None => Ok(()),
    }
}

#[tauri::command]
fn save_map(dir: PathBuf, state: Shared) -> Result<(), String> {
    state.lock().unwrap().save(&dir)
}

#[tauri::command]
fn load_map(dir: PathBuf, app: AppHandle, state: Shared) -> Result<(), String> {
    let mut editor = state.lock().unwrap();
    editor.load(&dir)?;
    emit(&app, EV_SNAPSHOT, editor.map.clone())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .manage(Mutex::new(Editor::default()))
        .invoke_handler(tauri::generate_handler![snapshot, apply, undo, redo, save_map, load_map])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
