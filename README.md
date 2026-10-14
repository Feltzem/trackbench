# TrackBench

Desktop app for traffic surveys recorded with DataFromSky (DFS). It opens the trajectory CSV that DFS Viewer exports. You draw gates and regions over the camera frame and get counts, peak hours, origin–destination, speeds, waiting times and near-miss screening. Native builds run on macOS and Windows. A Power BI custom visual built from the same code lives in [`powerbi/`](powerbi/README.md).

## Download

Get the latest build from [Releases](https://github.com/Feltzem/trackbench/releases/latest):

| File | For |
|---|---|
| `TrackBench_<ver>_universal.dmg` | macOS (Apple Silicon and Intel) |
| `TrackBench_<ver>_x64-setup.exe` | Windows installer |
| `TrackBench_<ver>_x64_en-US.msi` | Windows installer for managed deployment |
| `TrackBench-PowerBI-v<ver>.pbiviz` | Power BI custom visual |

To publish a release, bump `version` in `src-tauri/tauri.conf.json` (and `Cargo.toml`, `powerbi/pbiviz.json`) and push to `main`. When that version has no tag yet, CI creates release `v<version>` and attaches all four files.

## Quick start

| Step | macOS | Windows |
|---|---|---|
| Install Rust | `curl https://sh.rustup.rs -sSf \| sh` | [rustup-init.exe](https://rustup.rs) |
| System deps | Xcode Command Line Tools: `xcode-select --install` | WebView2 (built into Windows 10/11) and MSVC Build Tools |
| Run from source | `cargo run --release` | `cargo run --release` |
| Open a survey at launch | `cargo run --release -- ~/surveys/20260611_070000.csv` | `cargo run --release -- C:\surveys\20260611_070000.csv` |
| Build installers | `cargo install tauri-cli --version "^2" --locked`, then `cargo tauri build` | same |

Installers land in `target/release/bundle/` (`dmg/` on macOS, `msi/` and `nsis/` on Windows). The GitHub Actions workflow builds both, plus the Power BI `.pbiviz`, on every push to `main`. Download them from the run's **Artifacts**.

## Getting data out of DFS

The `.tlgx` file is encrypted, and TrackBench does not read it. Export from DFS Viewer instead:

1. **Analysis › Export Trajectories to CSV**
2. All object types, whole video, image coordinates in pixels
3. Keep the default file name. TrackBench reads the survey date and start time from `YYYYMMDD_HHMMSS` in it.

A clean still from the survey video (1920×1080) works as the background frame. Use **File › Open Background Frame**.

## Layout

```
trackbench/
├── crates/trackbench-core/   Rust: DFS CSV parser, binary encoder, gate crossings. No dependencies.
│   └── tests/                Fixture tests + check against the DFS Viewer report
├── src-tauri/                Rust: Tauri shell — window, native menu, dialogs, file I/O
│   ├── src/main.rs
│   ├── tauri.conf.json
│   └── icons/
├── ui/                       Interface: HTML, CSS, JS. No build step.
│   ├── index.html
│   └── js/
│       ├── bridge.js         Native calls (Tauri) or browser fallbacks
│       ├── engine.js         Interactive analysis: crossings, intervals, OD, regions, PET
│       ├── app.js            Drawing, canvas, panels, exports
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
trackbench-core::encode               "TBK1" + JSON header + f64 t[] + f32 x[] y[] v[]
        │   tauri::ipc::Response (raw bytes, no JSON number parsing)
        ▼
ui/js/bridge.js decodeTracks          typed-array views, zero copy
        │
        ▼
ui/js/engine.js + app.js              gates, analysis, canvas
```

A 12-hour survey with 110,832 points parses and renders in about a second.

## Analysis

| Feature | Detail |
|---|---|
| Gate counts | Each object once per gate at its first crossing, matching DFS Viewer, or every crossing. Two named directions per gate. |
| Intervals | 5, 10, 15, 30 or 60 min, clock-aligned |
| Peak hour | Rolling 60 min in 15 min steps. PHF = V / (4 × peak 15 min). |
| Placement check | Recounts each gate shifted ±8 px and stretched ±15 px. Flags gates whose count moves more than 8%. |
| OD and routes | First gate → last gate matrix, plus full direction-aware gate sequences |
| Speeds | Mean, 15th, 50th, 85th per gate and mode. Uses DFS native units (kpx/h) until you add scale references. |
| Calibration | One or more scale lines of known length, blended by inverse distance. This suits wide-angle lenses. |
| Regions | Entries, time inside, share stopped 2 s or more, wait percentiles, peak occupancy |
| Safety | Post-encroachment time between crossing paths (default: mixed modes, PET ≤ 2 s, angle ≥ 30°) |
| Data quality | Tracks crossing no gate, likely track breaks (new track within 3 s and 50 px), very short tracks, manual exclusions |
| Exports | Excel workbook (10 sheets), crossing events CSV, full-frame PNG, project JSON |

## Validation

`cargo test -p trackbench-core` runs the fixture tests. With the Ward St / Tainui St export at `samples/trajectories.csv`, it also checks against the DFS Viewer report:

| Check | DFS Viewer | TrackBench |
|---|---|---|
| Tracks | 795 | 795 |
| Total distance | 518,229.41 px | 518,229.4 px |
| Across Tainui | 185 | 184 |
| Tainui south path | 148 | 148 |
| Ward south path | 475 | 476 |

The gates were traced by eye from the DFS heatmap. A one-object difference is within that tracing error.

## Projects and persistence

- Gates, regions, scale and exclusions autosave per survey file name in the app's local storage.
- **File › Save Project** writes a `.trackbench.json` to reuse the setup on another day at the same site.
- When you open a new CSV, gates from the current survey carry over.

## Developing the UI

The UI also runs in a plain browser, with file pickers and downloads standing in for the native bridge:

```sh
python3 -m http.server -d ui 8000   # then open http://localhost:8000
```

Under Tauri, `window.__TAURI__` is present and `bridge.js` switches to the Rust commands.

## Rust commands

| Command | Purpose |
|---|---|
| `pick_csv` | Native open dialog for `.csv`/`.txt` |
| `load_tracks(path)` | Read, parse and encode a DFS CSV. Rejects `.tlgx` with instructions. |
| `pick_image`, `read_file(path)` | Background frames and dropped files as raw bytes |
| `pick_project` | Project JSON as text |
| `save_file` | Raw request body + `x-filename` header → native save dialog |
| `take_pending_files` | Paths from argv or macOS "Open With" received before the UI loaded |

The native menu sends ids (`open_csv`, `export_xlsx`, `undo`, …) to the UI as `menu` events.

## Distribution notes

- macOS builds are ad-hoc signed (`signingIdentity: "-"`). A downloaded `.dmg` triggers Gatekeeper. Right-click the app and choose **Open** the first time, or run `xattr -dr com.apple.quarantine /Applications/TrackBench.app`. Notarisation needs an Apple Developer ID. Add `APPLE_*` secrets to the workflow to enable it.
- Windows builds are unsigned, so SmartScreen shows **More info › Run anyway** on first launch. Code-signing needs a certificate.
- Fonts load from Google Fonts when online. Offline, the UI falls back to system fonts.
