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

**macOS:** the app is not notarised. The first time, right-click TrackBench in Applications and choose **Open**.
**Windows:** the installer is unsigned. SmartScreen shows **More info › Run anyway**.
**Power BI:** Visualizations › … › **Import a visual from a file**. Load data with `powerbi/powerquery/Track Points.pq`. See [powerbi/README.md](https://github.com/Feltzem/trackbench/blob/main/powerbi/README.md).
