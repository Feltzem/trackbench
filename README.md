# TrackBench

Desktop app for traffic surveys recorded with DataFromSky (DFS). It opens the trajectory CSV that DFS Viewer exports. You draw gates and regions over the camera frame and get counts, peak hours, origin–destination, speeds, waiting times and near-miss screening. With a calibrated camera, tracks are mapped to the ground in NZTM2000 and exported to GIS. Native builds run on macOS and Windows. A Power BI custom visual built from the same code lives in [`powerbi/`](powerbi/README.md).

## Download

Get the latest build from [Releases](https://github.com/Feltzem/trackbench/releases/latest):

| File | For |
|---|---|
| `TrackBench_<ver>_universal.dmg` | macOS (Apple Silicon and Intel) |
| `TrackBench_<ver>_x64-setup.exe` | Windows installer |
| `TrackBench_<ver>_x64_en-US.msi` | Windows installer for managed deployment |
| `TrackBench-PowerBI-v<ver>.pbiviz` | Power BI custom visual |
| `TrackBench-Automation-v<ver>.zip` | Node CLI and local MCP server |

To publish a release, synchronize `version` in `src-tauri/tauri.conf.json`,
workspace `Cargo.toml`/`Cargo.lock` and
`automation/package.json`/`automation/package-lock.json`. Increment both
four-part versions in `powerbi/pbiviz.json`, update `.github/release-notes.md`
and push to `main`. When the app version has no tag yet, CI tests and builds
all packages, then creates release `v<version>` with all five files attached.

## Quick start

| Step | macOS | Windows |
|---|---|---|
| Install Rust | `curl https://sh.rustup.rs -sSf \| sh` | [rustup-init.exe](https://rustup.rs) |
| System deps | Xcode Command Line Tools: `xcode-select --install` | WebView2 (built into Windows 10/11) and MSVC Build Tools |
| Run from source | `cargo run --release` | `cargo run --release` |
| Open a survey at launch | `cargo run --release -- ~/surveys/20260611_070000.csv` | `cargo run --release -- C:\surveys\20260611_070000.csv` |
| Build installers | `cargo install tauri-cli --version "^2" --locked`, then `cargo tauri build` | same |

Installers land in `target/release/bundle/` (`dmg/` on macOS, `msi/` and `nsis/` on Windows). The GitHub Actions workflow builds both, plus the Power BI `.pbiviz`, on every push to `main`. Download them from the run's **Artifacts**.

### Run and debug on Windows in VS Code

Install the **Desktop development with C++** workload in Visual Studio Build
Tools (including the Windows SDK), WebView2, and the recommended VS Code
extensions (**C/C++** and **rust-analyzer**). Install the MSVC Rust toolchain:

```powershell
rustup toolchain install stable-x86_64-pc-windows-msvc
```

Select **TrackBench (Windows)** in **Run and Debug**, then press **F5** to
compile and debug, or **Ctrl+F5** to compile and run without debugging.
**Ctrl+Shift+B** builds only; **Tasks: Run Task > Run TrackBench (Windows)**
builds and launches from the terminal. These use an unoptimized debug build
with native Rust debugging; the UI is embedded directly and needs no frontend
build step. The executable is
`target\x86_64-pc-windows-msvc\debug\trackbench.exe`.

The build task selects MSVC explicitly, so it also works when your default
Rust toolchain is GNU. It does not build installers or change your default
toolchain. To open a survey when debugging, add its absolute path to `args`
in [`.vscode/launch.json`](.vscode/launch.json).

## Getting data out of DFS

TrackBench does not read `.tlgx` files. Export from DFS Viewer instead:

1. **Analysis › Export Trajectories to CSV**
2. All object types, whole video, image coordinates in pixels
3. Keep the default file name. TrackBench reads the survey date and start time from `YYYYMMDD_HHMMSS` in it.

A clean still from the survey video (1920×1080) works as the background frame. Use **File › Open Background Frame**.

For ground calibration, an orthophoto in NZTM2000 with a world file (`.jgw`, `.pgw` or `.tfw`) lets you pick control points on a map. Export one from QGIS over the LINZ aerial basemap, or download JPEG or PNG imagery with a world file from the LINZ Data Service. Use **File › Open Orthophoto**.

## Headless automation

The optional [`automation/`](automation/README.md) package provides a Node CLI
and local stdio MCP server for offline CSV heatmaps, sequential recipes,
structured JSON/CSV/XLSX, matched before/after comparisons, crossing episodes
and quality/provenance reports. It reuses the desktop analysis and heat renderer
without opening the application. See its installation guide and
[runnable synthetic recipe](automation/examples/monitoring.json).

Download the automation ZIP from the release, extract the whole archive, install
its Node dependencies and pinned Chromium, then run the CLI or register its MCP
server with dedicated input/output roots. v0.4 also supports reviewed
changed-camera geometry mappings, class/gate-aware coverage and interruptible
CPU analysis. Raw `.tlgx` decoding/import is explicitly out of scope; export CSV
from DFS Viewer first.

### MCP: export green cyclist tracks over a video background

The MCP tools are `inspect_survey`, `export_heatmap`, `analyse_survey`,
`run_monitoring_recipe` and `compare_surveys`. Register the local server as
described in [MCP registration](automation/README.md#mcp-registration), with
approved input roots covering both the CSV and background image, and an approved
output root covering the destination. Restart/reconnect the MCP server after
updating the automation code so the host refreshes its tool schema.

Call `export_heatmap` with this argument shape (replace the example paths):

```json
{
  "job": {
    "schemaVersion": 1,
    "input": "C:\\surveys\\seddon_tainui_2026-06-11_070000_trajectories.csv",
    "classes": ["bicycle"],
    "heatmap": {
      "kind": "tracks",
      "background": "C:\\surveys\\backgrounds\\seddon_tainui_2026-06-11_070000_background.png",
      "colour": "#5bbb3d",
      "lineWidth": 1.5,
      "opacity": 0.65,
      "width": 1920,
      "height": 1080
    },
    "output": "C:\\surveys\\exports\\seddon_tainui_2026-06-11_070000_cyclist_tracks.png"
  }
}
```

`kind: "tracks"` draws trajectory lines like the desktop **Tracks** layer,
without volume/dwell heat, gates or application UI. `kind: "volume"` (the
default) and `"dwell"` instead draw density heatmaps. A background is optional,
but must be a local PNG/JPEG still from the same camera view. No video decoding
is required. Fragment gaps are not bridged. Colour, line width and opacity
control the track appearance; heat smoothing/intensity do not affect lines.
Recording coverage is not required for raw tracks. Use `survey.date/start`
with `date/from/to` if selecting a calendar window; do not infer recording
coverage from trajectory extent.

Give a full output filename, not just a directory. Existing outputs are
protected unless the job explicitly sets `"overwrite": true`; use a different
filename to retain an earlier heatmap. `OUTSIDE_INPUT_ROOT` or
`OUTSIDE_OUTPUT_ROOT` requires updating the host-approved roots, not bypassing
them. The MCP reply reports the saved path, dimensions, contributing tracks
and background hash; it does not return the PNG bytes.

## Layout

```
trackbench/
├── crates/trackbench-core/   Rust: DFS CSV parser and binary encoder. No dependencies.
│   └── tests/                Fixture tests + check against the DFS Viewer report
├── crates/trackbench-gpkg/   Rust: GeoPackage writer for GIS export (rusqlite, bundled SQLite)
├── src-tauri/                Rust: Tauri shell — window, native menu, dialogs, file I/O
│   ├── src/main.rs
│   ├── tauri.conf.json
│   └── icons/
├── ui/                       Interface: HTML, CSS, JS. No build step.
│   ├── index.html
│   ├── guide.html            In-app user guide (Help menu, F1, the ? button)
│   └── js/
│       ├── bridge.js         Native calls (Tauri) or browser fallbacks
│       ├── geo.js            Lens models, ground homography, NZTM2000, world files, smoothing
│       ├── engine.js         The analysis engine: parsing, corrections, selections, calibration, crossings, OD, regions, PET
│       ├── runner.js         Sends heavy analysis to worker.js, or runs it inline
│       ├── worker.js         Analysis off the UI thread
│       ├── app/              Interface modules: state, canvas, interaction, panels, exports
│       └── xlsx.js           Minimal .xlsx writer
├── powerbi/                  Power BI custom visual + Power Query scripts (see powerbi/README.md)
├── samples/                  Survey exports for local testing (git-ignored)
└── .github/workflows/        CI: core tests, macOS .dmg, Windows .msi/.exe, Power BI .pbiviz
```

## How a CSV gets to the screen

```
File › Open (⌘O / Ctrl+O), drag-drop, CLI arg or recent file
        │
        ▼
src-tauri  load_tracks(path)          native dialog, std::fs::read
        │
        ▼
trackbench-core::parse_dfs            quote-aware split, detects 6 or 8 fields per point
        │
        ▼
trackbench-core::encode               "TBK2" + JSON header + f64 t[] (world x[] y[]) + f32 x[] y[] v[] acc[] (u16 region[])
        │   tauri::ipc::Response (raw bytes, no JSON number parsing)
        ▼
TB.decodeTracks (engine.js)           typed-array views, zero copy
        │
        ▼
TB.applyEdits, TB.applyCalibration    project corrections; lens + homography → ground paths, km/h, headings
        │
        ▼
ui/js/runner.js → worker.js           crossings, PET, regions, placement checks off the UI thread
        │
        ▼
ui/js/app/                            routes, quality, panels, canvas
```

TBK2 keeps every DFS column: per-point acceleration, world coordinates when the export has them (metres or degrees, kept as f64), DFS traffic regions, and the per-object colour, plate, entry/exit gates and times. The layout is documented in [`binary.rs`](crates/trackbench-core/src/binary.rs).

A 12-hour survey with 110,832 points parses and renders in about a second.

## Analysis

| Feature | Detail |
|---|---|
| Gate counts | Each object once per gate at its first crossing, matching DFS Viewer, or every crossing. Two named directions per gate. |
| Intervals | 5, 10, 15, 30 or 60 min, clock-aligned |
| Peak hour | Rolling 60 min in 15 min steps. PHF = V / (4 × peak 15 min). |
| Placement check | Recounts each gate shifted ±8 px and stretched ±15 px. Flags gates whose count moves more than 8%. |
| OD and routes | First gate → last gate matrix, full direction-aware sequences, and movement breakdowns by class and time |
| Speeds | Mean, 15th, 50th, 85th per gate and mode. DFS native units (kpx/h) until the camera is calibrated, then km/h from smoothed ground paths. |
| Ground calibration | Lens model (standard Brown–Conrady or fisheye, OpenCV-compatible) fitted from traced straight features, then a homography from four or more control points. Shows the error at each point and with each point held out, plus a ground grid drawn through the model. Scale lines still work without control points. |
| Map view | Top-down view in metres, north up, over an orthophoto placed by its world file. Tracks, heat maps, gates, regions and interactions all draw on the ground. |
| Regions | Entries, time inside, share stopped 2 s or more, wait percentiles, peak occupancy |
| Safety | Post-encroachment time between crossing paths (default: mixed modes, PET ≤ 2 s, angle ≥ 30°). Measured in ground cells once calibrated. |
| Data quality | No-gate and entry/exit-only tracks, ranked likely fragment links, short-path reasons and distributions, exclusions |
| Tracks | Searchable, sortable table of every track. The inspector charts speed, acceleration and heading over time with gate crossings and region visits. |
| Corrections | Merge fragments, split a track at the playhead, reclassify. Stored as an ordered log in the project; the loaded data never changes. A merge keeps the gap uncounted unless you bridge it. |
| Saved selections | Named filters by mode, time, gate order, regions, speed, duration, length, quality flag or explicit track list. The active selection narrows every tab, the map and the exports. |
| Review | Open, confirmed, rejected or noted, with a note, reviewer and time, for interactions, flagged tracks, fragment links and any track. |
| Exports | Excel workbook (overview, movement, quality, corrections and analysis sheets, with review columns), crossing events CSV (with easting, northing, longitude, latitude once calibrated), full-frame PNG, project JSON, GIS layers as GeoPackage (desktop) or GeoJSON |

Movement quality is based on observed tracks and configured gate roles. A
one-sided crossing can be caused by a cropped time window or view, and
candidate fragment links are review suggestions rather than automatic OD
corrections. Short-path duration and pixel-distance thresholds are adjustable;
short tracks are not automatically excluded.

## Validation

`engine.js` is the analysis engine for the app and the Power BI visual. The Rust parser and the JS parser must agree, so both test suites check the same expectations in [`tests/fixtures/expected.json`](crates/trackbench-core/tests/fixtures/expected.json), and the JS tests decode a TBK2 file written by Rust (`mini_world.tbk2`).

```sh
cargo test -p trackbench-core -p trackbench-gpkg   # Rust parser, encoder, gate oracle, GeoPackage writer
node --test ui/test/*.test.js                      # JS parser, decoder, analysis, corrections, calibration, NZTM, worker protocol
```

Both suites also check the Ward St / Tainui St export against the DFS Viewer report. They look for it in this order: `TB_DFS_SAMPLE`, `samples/trajectories.csv`, then `samples/*tainui*_trajectories.csv`. Set `TB_REQUIRE_SAMPLE=1` to fail instead of skipping when it is missing. CI has no survey data, so it skips this check.

| Check | DFS Viewer | TrackBench |
|---|---|---|
| Tracks | 795 | 795 |
| Total distance | 518,229.41 px | 518,229.4 px |
| Across Tainui | 185 | 184 |
| Tainui south path | 148 | 148 |
| Ward south path | 475 | 476 |

The gates were traced by eye from the DFS heatmap. A one-object difference is within that tracing error.

After a deliberate change to the binary format, regenerate the golden file with `TB_UPDATE_GOLDEN=1 cargo test -p trackbench-core`.

Calibration is tested against synthetic cameras with known ground truth (fisheye and standard lenses). The NZTM2000 projection is checked against pyproj to the millimetre.

## Projects and persistence

- Gate roles, regions, calibration, corrections, saved selections, reviews, thresholds and exclusions autosave per survey file name in the app's local storage.
- **File › Save Project** writes a `.trackbench.json` to reuse the setup on another day at the same site.
- When you open a new CSV, gates, regions and the camera calibration carry over.
- Background frames and orthophotos are not stored. The project keeps the orthophoto's placement, so reload the image to see it.
- Your reviewer name is kept per computer (Setup tab) and recorded with reviews and corrections.

## Developing the UI

The UI also runs in a plain browser, with file pickers and downloads standing in for the native bridge:

```sh
python3 -m http.server -d ui 8000   # then open http://localhost:8000
```

Under Tauri, `window.__TAURI__` is present and `bridge.js` switches to the Rust commands.

The files in `ui/js/app/` are plain scripts that share one scope. They load in the order listed in `index.html`, and `powerbi/scripts/sync-ui.mjs` reads that list to build the visual. Heavy analysis runs in `worker.js`. Where a worker cannot start (Power BI, or `index.html` opened from `file://`), `runner.js` runs the same operations inline.

Click **Fit** beside the canvas zoom controls (or press **F**) to centre the
entire track extent and background frame in the viewing area with a small margin.
The background stays aligned to the survey coordinates while fitting.

## Rust commands

| Command | Purpose |
|---|---|
| `pick_csv` | Native open dialog for `.csv`/`.txt` |
| `load_tracks(path)` | Read, parse and encode a DFS CSV. Rejects `.tlgx` with instructions. |
| `pick_image`, `read_file(path)` | Background frames and dropped files as raw bytes |
| `pick_project` | Project JSON as text |
| `save_file` | Raw request body + `x-filename` header → native save dialog |
| `pick_georef_image` | Orthophoto path, plus its world file text when one sits beside it |
| `pick_text(label, exts)` | A text file such as a world file or control point CSV |
| `save_gpkg` | GIS layers as JSON in the request body → GeoPackage via the save dialog |
| `take_pending_files` | Paths from argv or macOS "Open With" received before the UI loaded |

The native menu sends ids (`open_csv`, `export_xlsx`, `undo`, …) to the UI as `menu` events.

## Distribution notes

- macOS builds are ad-hoc signed (`signingIdentity: "-"`). A downloaded `.dmg` triggers Gatekeeper. Right-click the app and choose **Open** the first time, or run `xattr -dr com.apple.quarantine /Applications/TrackBench.app`. Notarisation needs an Apple Developer ID. Add `APPLE_*` secrets to the workflow to enable it.
- Windows builds are unsigned, so SmartScreen shows **More info › Run anyway** on first launch. Code-signing needs a certificate.
- Fonts load from Google Fonts when online. Offline, the UI falls back to system fonts.
