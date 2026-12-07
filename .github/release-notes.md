## What's new in 0.4.1

- **Trajectory PNGs through CLI and MCP.** Use `heatmap.kind: "tracks"` to draw individual trajectories over an optional local PNG/JPEG background, with configurable colour, line width and opacity. Class/time filters, fragment gaps and coverage gaps are preserved.
- **Origin-destination heatmap export.** Download the full matrix as a PNG from the Movements tab or Export menu, including gate labels, row/column totals, colour scale and survey details. The table, image and workbook share the same matrix.
- **Movement table layout.** Long route names wrap within the panel instead of forcing the tables wider.
- **Shared trajectory rendering.** Desktop and headless exports use the same path tracing, with regression checks for fragment cuts, invalid points and final samples.

Download the desktop installer for your platform, the Power BI visual, or
`TrackBench-Automation-v0.4.1.zip`. Automation requires Node 22.12+; extract the
whole archive and follow the installation commands below. See
[the v0.4.1 automation guide](https://github.com/Feltzem/trackbench/blob/v0.4.1/automation/README.md)
for trajectory export settings and approved-root MCP registration.
Restart/reconnect existing MCP servers after updating to refresh the tool schema.

The Power BI package version advances to `1.0.0.5`; its downloadable release
asset is labeled v0.4.1.

## What's new in 0.4.0

- **Headless CLI and MCP.** Offline CSV heatmaps, structured JSON/CSV/XLSX reports and five local Copilot tools, without opening the desktop app.
- **Monitoring recipes.** Reusable site geometry, source-specific corrections, class/gate-aware coverage, crossing episodes, quality and provenance.
- **Before/after comparison.** Explicit matched periods, exposure-weighted rates, pooled distributions and common-scale PNGs. Reviewed changed-camera mappings preserve canonical gate/region definitions.
- **Interruptible analysis.** Bounded CPU child processes and owned browser cleanup support cancellation and timeouts.
- **CSV-only scope.** Raw `.tlgx` decoding/import is excluded; export trajectory CSV from DFS Viewer first.

**Automation:** download `TrackBench-Automation-v0.4.0.zip` and extract the **whole**
archive. Install Node 22.12+; from the extracted root run:

```powershell
npm --prefix automation ci --omit=dev
npm --prefix automation run install-browser
node automation\src\cli.mjs compare --recipe automation\examples\monitoring.json
```

The synthetic example writes reports, PNGs and a workbook under
`automation/examples/outputs`. Expected car entry rates: **1 before, 2 after**;
pedestrian crossings: **1 each**, observed wait median **1.5 seconds**.
Linux Chromium may require `npx playwright install --with-deps chromium` from
the automation folder. Install dependencies/browser once; analysis then runs
offline. See [the automation guide](https://github.com/Feltzem/trackbench/blob/v0.4.0/automation/README.md)
for jobs, geometry mappings, limits and approved-root MCP registration.

Desktop and Power BI retain their existing workflows. The Power BI package
version advances to `1.0.0.4` to avoid downgrading its existing four-part version;
its downloadable release asset is labeled v0.4.0.

## What's new in 0.3.2

- **Day chips.** The first button in the Days row switches between All and None. Switching off the last day now leaves no days selected.

## What's new in 0.3.1

- **Power BI.** Opening a project file in the visual no longer shifts clock times by the project's video start time.

## What's new in 0.3.0

- **Several survey days as one survey.** File › Open Trajectory CSVs takes a multi-select, and File › Add Survey Days adds more. Days from the same camera share the gates and the video start time.
- **Day chips.** A Days row shows each loaded day with its track count. Click to switch a day on or off; double-click to show one day alone. The selection filters the map, the heat layers and every tab.
- **Counts by day and hour.** The Counts tab shows a column per day, by gate, direction and mode. With several days in view, the interval charts fold onto one clock day.
- **Power BI for large surveys.** Export › Track points for Power BI writes the shown tracks, thinned to 5 points a second, with dates. `Track Points (TrackBench export).pq` loads it, and the visual shows the same day-by-hour table.
- **Exports without traffic regions.** DFS exports with five fields per point and date-only file names such as `20261029.csv` now load, in the app and in `Track Points.pq`.
- **Density shading.** Tracks build up where paths are used more. Colouring a large survey by speed or time of day no longer stalls.
- **Gate labels.** Labels are pills placed clear of gate lines, arrows and counts. Style offers names, numbers with a key, or none.
- **Toolbar.** A Gates toggle, a Legend toggle (hidden by default) and an All/None button for modes.
- **Colours.** Pedestrian, bicycle, bus and car defaults follow the HCC DFS render standard.

| File | For |
|---|---|
| `TrackBench_<version>_universal.dmg` | macOS, Apple Silicon and Intel |
| `TrackBench_<version>_x64-setup.exe` | Windows installer |
| `TrackBench_<version>_x64_en-US.msi` | Windows installer for managed deployment |
| `TrackBench-PowerBI-v<version>.pbiviz` | Power BI custom visual |
| `TrackBench-Automation-v<version>.zip` | Node CLI and local MCP server |

**macOS:** the app is not notarised. The first time, right-click TrackBench in Applications and choose **Open**.
**Windows:** the installer is unsigned. SmartScreen shows **More info › Run anyway**.
**Power BI:** Visualizations › … › **Import a visual from a file**. Load data with `powerbi/powerquery/Track Points.pq`. See [powerbi/README.md](https://github.com/Feltzem/trackbench/blob/main/powerbi/README.md).
