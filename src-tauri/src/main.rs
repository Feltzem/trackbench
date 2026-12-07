// TrackBench desktop shell.
//
// Rust owns everything that touches the file system: native open and save
// dialogs, reading and parsing the DataFromSky CSV (in trackbench-core), and
// files passed on the command line or through "Open With". The UI in ../ui
// does the interactive drawing and analysis.

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::Serialize;
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::menu::{Menu, MenuBuilder, MenuItemBuilder, SubmenuBuilder};
use tauri::{AppHandle, Emitter, Manager, Wry};
use tauri_plugin_dialog::DialogExt;

/// Files waiting for the UI: from argv at launch, or from macOS "Open With"
/// before the window has loaded.
struct Pending(Mutex<Vec<String>>);

#[derive(Serialize)]
struct TextFile {
    path: String,
    name: String,
    text: String,
}

fn file_name(p: &Path) -> String {
    p.file_name().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default()
}

fn pick(app: &AppHandle, label: &str, exts: &[&str]) -> Option<PathBuf> {
    app.dialog()
        .file()
        .add_filter(label, exts)
        .blocking_pick_file()
        .and_then(|p| p.into_path().ok())
}

/// Ask for a trajectory CSV. Returns its path, or None if cancelled.
#[tauri::command]
async fn pick_csv(app: AppHandle) -> Option<String> {
    pick(&app, "DataFromSky trajectory export", &["csv", "txt"]).map(|p| p.to_string_lossy().into_owned())
}

/// Ask for one or several trajectory CSVs (a week of survey days). Returns their paths.
#[tauri::command]
async fn pick_csvs(app: AppHandle) -> Vec<String> {
    app.dialog()
        .file()
        .add_filter("DataFromSky trajectory export", &["csv", "txt"])
        .blocking_pick_files()
        .map(|v| v.into_iter().filter_map(|p| p.into_path().ok()).map(|p| p.to_string_lossy().into_owned()).collect())
        .unwrap_or_default()
}

/// Parse a DFS trajectory CSV and hand the tracks to the UI as compact binary.
#[tauri::command]
async fn load_tracks(path: String) -> Result<Response, String> {
    let p = PathBuf::from(&path);
    if p.extension().is_some_and(|e| e.eq_ignore_ascii_case("tlgx")) {
        return Err("A .tlgx file is encrypted by DataFromSky. In DFS Viewer use Analysis › Export Trajectories to CSV, then open that CSV here.".into());
    }
    let bytes = std::fs::read(&p).map_err(|e| format!("Could not read {}: {e}", p.display()))?;
    let text = String::from_utf8_lossy(&bytes);
    let survey = trackbench_core::parse_dfs(&text, &file_name(&p)).map_err(|e| e.to_string())?;
    Ok(Response::new(trackbench_core::encode(&survey)))
}

/// Ask for a background frame. Returns the image bytes, or an empty body if cancelled.
#[tauri::command]
async fn pick_image(app: AppHandle) -> Result<Response, String> {
    match pick(&app, "Image", &["png", "jpg", "jpeg", "webp", "bmp"]) {
        Some(p) => std::fs::read(&p).map(Response::new).map_err(|e| e.to_string()),
        None => Ok(Response::new(Vec::<u8>::new())),
    }
}

/// Ask for a TrackBench project file.
#[tauri::command]
async fn pick_project(app: AppHandle) -> Result<Option<TextFile>, String> {
    let Some(p) = pick(&app, "TrackBench project", &["json"]) else { return Ok(None) };
    let text = std::fs::read_to_string(&p).map_err(|e| e.to_string())?;
    Ok(Some(TextFile { name: file_name(&p), path: p.to_string_lossy().into_owned(), text }))
}

/// Read a file the user dropped on the window.
#[tauri::command]
async fn read_file(path: String) -> Result<Response, String> {
    std::fs::read(&path).map(Response::new).map_err(|e| format!("Could not read {path}: {e}"))
}

/// Save bytes sent as the raw request body. Headers: `x-filename` (percent-encoded).
/// Returns the saved path, or None if the user cancelled.
#[tauri::command]
async fn save_file(app: AppHandle, request: Request<'_>) -> Result<Option<String>, String> {
    let data: Vec<u8> = match request.body() {
        InvokeBody::Raw(b) => b.clone(),
        InvokeBody::Json(v) => v.as_str().map(|s| s.as_bytes().to_vec()).ok_or_else(|| "Expected file contents".to_string())?,
    };
    let name = request
        .headers()
        .get("x-filename")
        .and_then(|v| v.to_str().ok())
        .map(pct_decode)
        .unwrap_or_else(|| "export".into());
    let ext = Path::new(&name).extension().map(|e| e.to_string_lossy().into_owned()).unwrap_or_default();
    let label = match ext.as_str() {
        "xlsx" => "Excel workbook",
        "csv" => "CSV",
        "png" => "PNG image",
        "json" => "TrackBench project",
        _ => "File",
    };
    let mut dlg = app.dialog().file().set_file_name(&name);
    if !ext.is_empty() {
        dlg = dlg.add_filter(label, &[ext.as_str()]);
    }
    let Some(target) = dlg.blocking_save_file().and_then(|p| p.into_path().ok()) else { return Ok(None) };
    std::fs::write(&target, data).map_err(|e| format!("Could not save {}: {e}", target.display()))?;
    Ok(Some(target.to_string_lossy().into_owned()))
}

/// Ask for a georeferenced image. Returns its path and the text of its world file
/// (same name with .jgw, .pgw, .tfw, .wld, .jpgw, .pngw or .tifw) when one sits beside it.
#[derive(Serialize)]
struct GeoImage {
    path: String,
    name: String,
    world: Option<String>,
}

#[tauri::command]
async fn pick_georef_image(app: AppHandle) -> Option<GeoImage> {
    let p = pick(&app, "Orthophoto", &["png", "jpg", "jpeg", "tif", "tiff", "webp"])?;
    let world = ["jgw", "pgw", "tfw", "wld", "jpgw", "pngw", "tifw", "JGW", "PGW", "TFW", "WLD"]
        .iter()
        .map(|e| p.with_extension(e))
        .find(|w| w.is_file())
        .and_then(|w| std::fs::read_to_string(w).ok());
    Some(GeoImage { name: file_name(&p), path: p.to_string_lossy().into_owned(), world })
}

/// Ask for a text file with one of `exts`: world files and control point lists.
#[tauri::command]
async fn pick_text(app: AppHandle, label: String, exts: Vec<String>) -> Result<Option<TextFile>, String> {
    let exts: Vec<&str> = exts.iter().map(String::as_str).collect();
    let Some(p) = pick(&app, &label, &exts) else { return Ok(None) };
    let text = std::fs::read_to_string(&p).map_err(|e| e.to_string())?;
    Ok(Some(TextFile { name: file_name(&p), path: p.to_string_lossy().into_owned(), text }))
}

/// Write the GIS layers sent as JSON in the request body to a GeoPackage chosen in a save dialog.
/// Headers: `x-filename` (percent-encoded). Returns the saved path, or None if cancelled.
#[tauri::command]
async fn save_gpkg(app: AppHandle, request: Request<'_>) -> Result<Option<String>, String> {
    let InvokeBody::Raw(json) = request.body() else { return Err("Expected GIS layers as raw JSON".into()) };
    let name = request.headers().get("x-filename").and_then(|v| v.to_str().ok()).map(pct_decode).unwrap_or_else(|| "export.gpkg".into());
    let dlg = app.dialog().file().set_file_name(&name).add_filter("GeoPackage", &["gpkg"]);
    let Some(target) = dlg.blocking_save_file().and_then(|p| p.into_path().ok()) else { return Ok(None) };
    trackbench_gpkg::write_json(&target, json)?;
    Ok(Some(target.to_string_lossy().into_owned()))
}

/// Files passed at launch that the UI has not opened yet.
#[tauri::command]
fn take_pending_files(state: tauri::State<'_, Pending>) -> Vec<String> {
    std::mem::take(&mut *state.0.lock().unwrap())
}

fn pct_decode(s: &str) -> String {
    fn hex(c: u8) -> Option<u8> {
        match c {
            b'0'..=b'9' => Some(c - b'0'),
            b'a'..=b'f' => Some(c - b'a' + 10),
            b'A'..=b'F' => Some(c - b'A' + 10),
            _ => None,
        }
    }
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() {
            if let (Some(h), Some(l)) = (hex(b[i + 1]), hex(b[i + 2])) {
                out.push(h * 16 + l);
                i += 3;
                continue;
            }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn launch_files() -> Vec<String> {
    std::env::args()
        .skip(1)
        .filter(|a| !a.starts_with('-'))
        .map(PathBuf::from)
        .filter(|p| p.is_file())
        .map(|p| std::fs::canonicalize(&p).unwrap_or(p).to_string_lossy().into_owned())
        .collect()
}

fn build_menu(app: &AppHandle) -> tauri::Result<Menu<Wry>> {
    let item = |id: &str, label: &str, accel: Option<&str>| {
        let mut b = MenuItemBuilder::with_id(id, label);
        if let Some(a) = accel {
            b = b.accelerator(a);
        }
        b.build(app)
    };
    let file = SubmenuBuilder::new(app, "File")
        .item(&item("open_csv", "Open Trajectory CSVs…", Some("CmdOrCtrl+O"))?)
        .item(&item("add_day", "Add Survey Days…", Some("CmdOrCtrl+Shift+D"))?)
        .item(&item("open_img", "Open Background Frame…", Some("CmdOrCtrl+Shift+O"))?)
        .item(&item("open_proj", "Open Project…", None)?)
        .separator()
        .item(&item("save_proj", "Save Project…", Some("CmdOrCtrl+S"))?)
        .separator()
        .item(&item("export_xlsx", "Export Survey Workbook…", Some("CmdOrCtrl+E"))?)
        .item(&item("export_csv", "Export Gate Crossings…", None)?)
        .item(&item("export_pbi", "Export Track Points for Power BI…", None)?)
        .item(&item("export_png", "Export Snapshot…", None)?)
        .item(&item("export_od_png", "Export Origin–Destination Heatmap…", None)?)
        .item(&item("export_gpkg", "Export GIS GeoPackage…", None)?)
        .item(&item("export_geojson", "Export GIS GeoJSON…", None)?)
        .separator()
        .item(&item("open_ortho", "Open Orthophoto…", None)?)
        .build()?;
    // Undo is custom so the canvas gets it; text fields fall back to native undo in the UI.
    let edit = SubmenuBuilder::new(app, "Edit")
        .item(&item("undo", "Undo", Some("CmdOrCtrl+Z"))?)
        .separator()
        .cut()
        .copy()
        .paste()
        .select_all()
        .separator()
        .item(&item("delete", "Delete Selected", None)?)
        .build()?;
    let view = SubmenuBuilder::new(app, "View")
        .item(&item("fit", "Fit Frame", Some("CmdOrCtrl+0"))?)
        .item(&item("play", "Play / Pause", Some("CmdOrCtrl+P"))?)
        .item(&item("view_toggle", "Camera / Map View", Some("CmdOrCtrl+M"))?)
        .build()?;
    let tools = SubmenuBuilder::new(app, "Tools")
        .item(&item("tool_select", "Select", None)?)
        .item(&item("tool_gate", "Draw Gate", None)?)
        .item(&item("tool_region", "Draw Region", None)?)
        .item(&item("tool_scale", "Add Scale Reference", None)?)
        .item(&item("tool_line", "Trace Straight Line", None)?)
        .item(&item("tool_cp", "Place Control Point", None)?)
        .build()?;

    let mut menu = MenuBuilder::new(app);
    #[cfg(target_os = "macos")]
    {
        let app_menu = SubmenuBuilder::new(app, "TrackBench")
            .about(None)
            .separator()
            .services()
            .separator()
            .hide()
            .hide_others()
            .show_all()
            .separator()
            .quit()
            .build()?;
        menu = menu.item(&app_menu);
    }
    let window = SubmenuBuilder::new(app, "Window").minimize().fullscreen().close_window().build()?;
    let help = SubmenuBuilder::new(app, "Help")
        .item(&item("help_guide", "TrackBench User Guide", Some("F1"))?)
        .build()?;
    menu.item(&file).item(&edit).item(&view).item(&tools).item(&window).item(&help).build()
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(Pending(Mutex::new(launch_files())))
        .menu(build_menu)
        .on_menu_event(|app, event| {
            let _ = app.emit("menu", event.id().0.clone());
        })
        .invoke_handler(tauri::generate_handler![
            pick_csv,
            pick_csvs,
            load_tracks,
            pick_image,
            pick_project,
            read_file,
            save_file,
            pick_georef_image,
            pick_text,
            save_gpkg,
            take_pending_files
        ])
        .build(tauri::generate_context!())
        .expect("failed to start TrackBench")
        .run(|app, event| {
            let _ = (&app, &event);
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Opened { urls } = event {
                for url in urls {
                    if let Ok(p) = url.to_file_path() {
                        let path = p.to_string_lossy().into_owned();
                        if let Some(state) = app.try_state::<Pending>() {
                            state.0.lock().unwrap().push(path.clone());
                        }
                        let _ = app.emit("open-file", path);
                    }
                }
            }
        });
}

#[cfg(test)]
mod tests {
    #[test]
    fn decodes_percent_names() {
        assert_eq!(super::pct_decode("Ward%20St%20%E2%80%94%20peds.xlsx"), "Ward St — peds.xlsx");
        assert_eq!(super::pct_decode("100%"), "100%");
    }
}
