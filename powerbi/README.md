# TrackBench for Power BI

A Power BI custom visual that runs the TrackBench interface over a report's track points: gates, regions, scale lines, heatmaps, speed map, playback, counts, OD, speeds, waiting times and PET screening. The visual and the desktop app share one codebase (`../ui`).

## Setup in a report

| Step | What to do |
|---|---|
| 1. Export from DFS | DFS Viewer › Analysis › Export Trajectories to CSV. All object types, whole video, image coordinates in pixels. |
| 2. Parameters | In Power BI Desktop, choose Home › Transform data to open Power Query Editor. There, choose Home › Manage Parameters › New Parameter. Add `DfsCsvPath` (Text, full file path) and `VideoStart` (Date/Time, fallback when the file name has no `YYYYMMDD_HHMMSS`). |
| 3. Track Points query | In Power Query Editor, choose Home › New Source › Blank Query › Advanced Editor. Paste [`powerquery/Track Points.pq`](powerquery/Track%20Points.pq) and name it **Track Points**. |
| 4. Import the visual | Visualizations › … › Import a visual from a file › `TrackBench.pbiviz` (from the CI artifact or `dist/`). |
| 5. Add fields | Track ID ← `TrackID`, Time ← `ClockSec`, Image X ← `X`, Image Y ← `Y`, Mode ← `Mode`, Speed ← `Speed`, Score ← `Score` |
| 6. Draw | Gates, regions and scale lines save inside the visual in the `.pbix`. |

Use `ClockSec` for Time. It needs no date hierarchy and gives correct clock times. A `Timestamp` column also works if you pick the field itself, not its hierarchy.

The parameters in this setup must be Power Query parameters, created in Power Query Editor. **Modeling › New parameter** creates a model (What-if) parameter instead; it cannot be used by the M query as `DfsCsvPath` or `VideoStart`.

## Large and multi-day surveys

A full day of traffic can hold five million points, and the visual takes about one million rows. For these surveys, prepare the points in the desktop app:

1. Open the first day in TrackBench, set the video start time in Setup, and add the other days with **File › Add Survey Day**.
2. Hide the modes the report does not need.
3. **Export › Track points for Power BI (.csv)**. Points are thinned to 5 a second.
4. Load that CSV with [`powerquery/Track Points (TrackBench export).pq`](powerquery/Track%20Points%20%28TrackBench%20export%29.pq).
5. Bind **Time ← `Timestamp`** (the field, not its date hierarchy). The Counts tab then shows a **By day and hour** table, and a slicer on `SurveyDate` narrows the visual to one day.

## Data shape

`Track Points`, one row per point:

| Column | Type | Notes |
|---|---|---|
| TrackID | text | DFS track ID |
| Mode | text | Pedestrian, Bicycle, Car, … |
| Score | number | Detection score % |
| PointIndex | int | Order within the track |
| VideoSec | number | Seconds from video start |
| Timestamp | datetime | VideoStart + VideoSec |
| ClockSec | number | Seconds since midnight. Use as the visual's Time. |
| SurveyDate | date | For date slicers |
| X, Y | number | Image pixels |
| Speed | number | Export's unit, kpx/h without calibration |

The Ward St / Tainui St survey produces 110,832 rows. The visual pages them in 30,000-row windows. Power BI caps a visual's data at about 1 million rows and 100 MB, which is several full survey days.

## How it behaves in a report

| Report action | Effect |
|---|---|
| Slicer or filter on SurveyDate, ClockSec, Mode, TrackID | TrackBench analyses only the filtered points |
| Highlight in TrackBench (OD cell, route, region, uncounted) › **Filter report** | Filters other visuals to those Track IDs (basic filter on `Track Points[TrackID]`) |
| **Clear filter** in the legend | Removes that filter |
| Export › workbook / crossings / project | Power BI download dialog. Needs the tenant setting that allows file downloads from custom visuals. |
| Open › Background frame | Picks a local image, shrinks it to 1600 px JPEG and saves it in the visual |
| Calibrate, corrections, selections, reviews | Work as in the desktop app and save in the visual with the gates |
| Open › Orthophoto | Picks the image, then its world file. The image is not saved in the report; its placement is. |
| Export › GIS | GeoJSON only, saved as `.json` because the download service does not accept `.geojson`. GeoPackage needs the desktop app. |

Format pane:

| Card | Settings |
|---|---|
| Survey | Name, date (YYYY-MM-DD), time zero (HH:MM:SS, keep 00:00:00 for ClockSec), speed unit, frame width and height |
| Layout | Analysis panel, header bar, dark theme |

## Movement quality and short paths

In **Setup**, assign each gate direction an Entry, Exit, or Unclassified role.
The **Movements** tab then summarizes routes by mode and time, and separates
complete, one-sided, no-gate, ambiguous, and unclassified tracks. Short-path
thresholds (duration and image-pixel length) can be changed in Setup; their
reason counts and mode/time breakdowns are shown separately from gate counts.

Nearby same-mode tracks are listed as candidate fragments using endpoint
distance, time gap, and heading continuity. The displayed score is a heuristic
ranking, not a probability. Review or dismiss findings in the visual; these
annotations save with the visual's project state, but do not modify report
tables, automatically merge tracks, or change OD counts. The workbook export
includes raw Track QA records and candidate fragment evidence.

## Gate crossings as a model table

Ordinary Power BI visuals can use the gates drawn in TrackBench.

1. TrackBench › Setup › **Gates for Power Query** › Copy
2. Add a Text parameter `GatesJson` with the copied JSON
3. Blank query › paste [`powerquery/Gate Crossings.pq`](powerquery/Gate%20Crossings.pq) › name it **Gate Crossings**
4. Add the measures in [`powerquery/measures.dax`](powerquery/measures.dax)

`Gate Crossings` columns: TrackID, Mode, Gate, Direction, DirectionName, Role, Timestamp, Interval15, Speed, IsFirstAtGate. `Role` is Entry, Exit, or Unclassified, as set in TrackBench; older gate JSON without role fields defaults to Unclassified. Counting rows with `IsFirstAtGate = TRUE` gives the same gate count as TrackBench and DFS Viewer. Relate `TrackID` to `Track Points[TrackID]` for cross-filtering.

## Build

```sh
cd powerbi
npm install
npm run package        # → dist/TrackBench.<version>.pbiviz
npm start              # dev server for the Power BI developer visual (needs pbiviz certificates)
```

`npm run sync` copies `../ui` into `src/gen/` and `style/trackbench.css`. Both `package` and `start` run it first. CI builds the `.pbiviz` on every push and uploads it as the **TrackBench-PowerBI** artifact.

## Files

```
powerbi/
├── capabilities.json        Data roles, 30k-row paging, saved objects, ExportContent privilege
├── pbiviz.json              Visual identity and API version
├── src/visual.ts            Host adapter: rows → tracks, saved state, filters, downloads, format pane
├── scripts/sync-ui.mjs      Shares ../ui with the visual
├── powerquery/              Track Points, Gate Crossings, suggested DAX
└── test/                    Browser harness with a mock Power BI host
```

## Limits

- The visual can't write tables back to the model. Gate Crossings recomputes from `GatesJson` on refresh.
- Snapshot PNG export is off because Power BI's download API takes txt, csv, json, xml, pdf and xlsx only.
- File pickers (background frame, project file) depend on the Power BI host allowing them inside visuals. Power BI Desktop allows them.
- Fonts fall back to Segoe UI because visuals can't load web fonts.
