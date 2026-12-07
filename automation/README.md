# TrackBench headless automation

Local DFS CSV analysis, offline camera heatmaps and trajectory overlays, sequential monitoring recipes,
matched before/after comparisons and a five-tool stdio MCP server. Desktop and
Power BI do not need these dependencies.

v0.4 supports DFS Viewer trajectory CSV exports. Raw `.tlgx` decoding/import
and desktop raw-file integration are explicitly out of scope. Unsupported
binary files fail with instructions to export CSV.

## Install and run

Requires Node 22.12+ and Playwright's pinned Chromium. Release publication waits
for Windows, macOS and Linux automation tests and all installer/visual builds.
Extract the **whole** automation archive, keeping both `automation/` and `ui/`.
From the repository or extracted root:

```powershell
npm --prefix automation ci
npm --prefix automation run install-browser
node automation\src\cli.mjs inspect --input C:\surveys\20261029_070000.csv
node automation\src\cli.mjs heatmap `
  --input C:\surveys\20261029_070000.csv --date 2026-10-29 `
  --classes motor_vehicles --smoothing 2 --intensity 1 `
  --width 1920 --height 1080 --output C:\surveys\exports\vehicles.png
node automation\src\cli.mjs compare --recipe automation\examples\monitoring.json
```

For a runtime-only archive installation, `npm ci --omit=dev` is sufficient.
Linux Chromium may also require `npx playwright install --with-deps chromium`
from `automation/`. Linux CI is pinned to Ubuntu 24.04, which is supported by
the pinned Playwright release; newer distribution images are not automatically
supported. Once dependencies/browser are installed, jobs run offline;
rendering blocks external requests. No GUI, Tauri process, network service,
desktop state, autosave or file dialog is used.

CLI stdout is JSON; errors are JSON on stderr. Exit codes: **0** completed,
**1** failed/partial job, **2** invalid arguments/schema. `--json` is accepted
for compatibility; all commands already emit JSON.

Commands:

| Command | Contract |
| --- | --- |
| `inspect` | Source hash, parser version, classes, point/track counts, frame, trajectory extent, metadata gaps |
| `heatmap` | Explicit PNG output path, resolved settings and contribution denominators |
| `analyse` | Selected structured metrics; `output` is a filename **prefix** for JSON/CSV/XLSX |
| `batch --recipe ...` | Sequential reports and completed/partial/failed manifest |
| `compare --recipe ...` | Batch plus explicitly matched comparison JSON/CSV/XLSX and common-scale PNGs |
| `mcp` | Stdio server with mandatory approved roots |

No overwrite by default. Set `overwrite: true` in JSON or `--overwrite` for a
direct job. Existing-file checks include sibling output formats and case-folded
batch collisions. Outputs use owned temporary sibling files and atomic
publication. A failed default (non-overwrite) multi-format publication removes
its newly created files. Explicit overwrite is not a multi-file transaction:
already replaced files cannot be rolled back after a subsequent I/O failure.

## Job contract (schemaVersion 1)

Use `--job path.json` for reproducibility. Relative assets/output paths resolve
beside that JSON, not beside the source CSV or an agent's working directory.
Unknown settings fail validation. Job JSON cannot be mixed with CLI overrides.

```json
{
  "schemaVersion": 1,
  "input": "20261029_070000.csv",
  "project": "site.trackbench.json",
  "survey": {"date":"2026-10-29","start":"07:00:00"},
  "date": "2026-10-29",
  "from": "07:00:00",
  "to": "09:00:00",
  "classes": "motor_vehicles",
  "minScore": 0,
  "countMode": "unique",
  "coverage": {"recorded":[[0,7200]],"unusable":[]},
  "heatmap": {
    "kind":"volume","colour":"#ffb347","cell":8,
    "smoothing":2,"intensity":1,"width":1920,"height":1080,
    "normalization":"fixed","maximum":10,"perObservedHour":false
  },
  "output": "outputs/vehicles.png"
}
```

`survey.date/start` describe the recording; top-level `date/from/to` select a
local calendar window. Metadata precedence is explicit recording override,
project envelope, then filename `YYYYMMDD_HHMMSS`. CSV does not supply verified
recording metadata. Missing/invalid calendar metadata errors; conflicting project
and filename metadata warn. Local dates are independent of machine timezone.
Windows crossing midnight are supported; a sample at the upper endpoint is
excluded. Without a calendar filter the window covers the trajectory extent,
**not** asserted recording duration.

Optional job settings: `selection` (explicit saved selection ID, never the UI's
active selection), `frame: [width,height]`, `metrics`, `crossings`, `pet`,
`formats: ["json","csv","xlsx"]`, `detailed`, `overwrite`.
Supported metrics: `counts`, `movements`, `od`, `speeds`, `regions`,
`crossings`, `quality`, `pet`. Unrequested metrics are omitted; unavailable
measurements use `null` plus a reason, not fabricated zeroes.
`heatmap.background` accepts a local PNG/JPEG; `title`, `legend` and annotated
`empty` are optional. Corrupt images fail. Empty jobs produce `NO_MATCHING_DATA`
and no PNG unless `empty: true` was requested.

Use `heatmap.kind: "tracks"` for individual trajectory lines, not density heat.
`colour`, `lineWidth` (output pixels, default 1.5) and `opacity` (0-1, default
0.65) control the lines. Fragment/timestamp gaps and unusable coverage intervals
are not connected. Only samples inside the selected half-open time intervals
are drawn; isolated samples do not form a line. The source frame, background
alignment and aspect ratio are preserved. Density-only settings (`cell`,
`smoothing`, `intensity`) do not affect tracks; per-hour, fixed and pooled
normalization are rejected. Returned `maximum` is `null` for tracks.

Classes are explicit lists or presets:
`active_modes = pedestrian,bicycle,e_scooter`;
`motor_vehicles = motorcycle,car,medium_vehicle,heavy_vehicle,bus`.
Unknown DFS classes remain unchanged and are reported. Corrections are applied
before class filtering. Missing edits/exclusions/selections error.

Volume is once per **detected track** per sampled cell, not unique real-world
people. Dwell clips sample residence at both window bounds; fragment breaks and
timestamp gaps greater than three median sample intervals are not bridged.
The shared heat renderer retains desktop smoothing, colour and opacity defaults.
Normalization is positive-cell P99.5 (`percentile`), explicit `fixed`, or recipe
`pooled` (maximum smoothed value across all eligible maps in a match-group/period).
Pooled/fixed settings are identical across compared frames. Aspect ratio is
preserved with centered letterboxing; filtering does not shrink the source frame.
Normalized grids divide by valid observed hours, and reject unknown exposure.
Combined heatmaps use the intersection of usable intervals for **all selected
classes**, giving one honest exposure denominator. Both raw and normalized
grids use this common support; volume deduplicates tracks across disjoint spans.
Optional `heatmap.gate` supplies a canonical gate ID as the coverage context
for gate-scoped masks. It does **not** select gate-crossing tracks or invent a
spatial occlusion polygon: use a saved `selection` for track membership.
Without this context, gate-scoped masks do not apply to a camera-wide map.
Results include `classIntervals`, `validIntervals`, `validHours` and the policy.
Compared/pooled maps use the same class/gate-aware matched exposure.

## Recipes and comparison

The runnable [example](examples/monitoring.json) and
[project](examples/site.trackbench.json) specify the complete schema:
`schemaVersion`, `recipeId`, optional positive `recipeVersion`, `site`,
`surveys`, `periods`, `classes`, `metrics`, `outputs`, and optional
`countMode`, `minScore`, `selection`, `crossings`, `pet`, `comparison`,
`detailed`, `continueOnError`, `overwrite`.

Each survey has stable `id`, `input`, `stage`, `matchGroup`,
`survey.date/start`, optional `coverage`, `context`, `correctionProject`,
`geometryProject`, `geometryMapping`, `frame`, and `viewId`. Periods have
`id/from/to` and refer to that survey's calendar day.
To select a subsequent date explicitly, use a single-source job.
Relative paths resolve beside the recipe. Output IDs are filesystem-safe and
never inferred from display names.

The site project supplies shared geometry/calibration. It may not carry
source-specific edits, exclusions, explicit selected track IDs or reviews.
A correction project must identify its CSV using `survey.fileName` or a
top-level `sourceHash`; its geometry must match the template or the explicit
per-survey geometry project. Changed camera pose/calibration requires both
`geometryProject` and `geometryMapping`; missing or invalid mappings fail.
Original project envelopes remain loadable.

### Changed-camera geometry

The geometry project supplies local gate/region coordinates and calibration,
without source-specific corrections, track IDs or reviews. The mapping is a
separate versioned JSON file:

```json
{
  "schemaVersion": 1,
  "siteGeometryHash": "<64-character SHA-256 from inspect with the site project>",
  "sourceGeometryHash": "<SHA-256 from inspect with the local geometry project>",
  "verification": {"status":"verified","evidence":"Reviewed correspondence record"},
  "gates": [{"source":"local-entry","site":"entry","reversed":false}],
  "regions": [{"source":"local-waiting","site":"waiting"}],
  "alignment": {
    "sourceFrame":[1920,1080], "frame":[1920,1080], "maxResidualPx":2,
    "controlPoints":[
      {"source":[20,30],"site":[0,0]},
      {"source":[120,30],"site":[100,0]},
      {"source":[120,130],"site":[100,100]},
      {"source":[20,130],"site":[0,100]}
    ]
  }
}
```

Provide a complete bijection for every site/source gate and region, not just
those illustrated. Hashes bind exact geometry definitions with canonical
object-key ordering. `verification` records the caller's reviewed assertion
and evidence; TrackBench does not infer or independently certify the site.
Reversed gates swap endpoints, roles and source saved-selection directions.
Counting roles must match; transformed endpoints/polygon vertices must align.
At least four non-collinear corresponding controls, an invertible homography,
and measured control/geometry residuals within the explicit 0–5 pixel tolerance
are required. The transform must not cross the source frame's projective horizon.
Supply a survey `frame` override if CSV-derived dimensions differ.

Analyses retain local calibration and physical units but use canonical IDs
and comparison geometry hashes. PNG coordinates and optional local background
images are transformed into the declared common site frame; perspective
backgrounds use inverse homography sampling with premultiplied-alpha bilinear
interpolation, without mesh seams. Headless pixel-readback canvases request
CPU-backed rendering; perspective pixels are written directly into the output
canvas, avoiding a cross-canvas copy. Explicit frame clipping preserves letterboxing.
Grid coordinates discard fitting
roundoff below one millionth of a pixel. Common output frames must match.
Local geometry, mapping/project hashes, evidence and alignment residuals are
recorded in JSON and workbook Methods/Provenance.

Coverage is explicitly asserted elapsed seconds, not inferred from detections:
`recorded` intervals and `unusable` entries shaped
`{"interval":[a,b],"reason":"...","gates":["id"],"classes":["car"]}`.
Optional mask lists restrict applicability. Intervals are half-open, unioned
once, validated and clipped. Known-empty valid observation gives zero;
unobserved/unknown coverage does not produce a zero-filled unavailable count.
Overlapping recordings error unless distinct `viewId`s explicitly assert
disjoint views; this does not perform cross-camera identity deduplication.

Comparison requires explicit before/after stages and
`coveragePolicy: "matched-valid-intervals"`. Within each explicit match group
and named period, intersect cohort unions of usable **local-clock** intervals,
then clip each survey to that common support. Unknown or absent common coverage
produces unavailable comparisons. Counts retain raw events and observed hours;
rates pool events/exposure, shares pool numerator/denominator, percentiles pool
observations (never per-survey percentiles). A defined observed movement absent
in another positively observed survey is zero; absent exposure is not.
Zero baselines have undefined percent change; shares also show percentage-point
change. Geometry/units/definitions are part of match keys. Context/weekday
differences warn. Results are descriptive, not causal effects, capacity, crash
risk, statistical significance or annualized estimates.

Crossings reference existing approach/refuge regions and directional entry/exit
gates, with optional ordered `stages`. Each has version, classes and
`stoppedBelow: {value,unit}`. Physical thresholds must use valid `km/h`
calibration; native pixel thresholds must explicitly use the native speed unit.
Gates use interpolated times; polygon arrivals/residence are sample-resolved.
Reports separate observed approach-to-entry elapsed time, stopped residence,
crossing/stage durations, refuge dwell, complete entries and incomplete/censored
cases. Repeated journeys form separate episodes. These are observed measures,
not full pedestrian delay, inferred intent or reasons for waiting.

PET requires explicit `pet: {threshold,angle,classes:[classA,classB]}`. Outputs
distinguish all screens, confirmed/rejected reviews, confirmed-screen rates and
review completeness. Reviews use the existing project's track-pair keys;
thresholds and review denominators are recorded. These remain observational
screens, not crash risk or exposure-adjusted safety effectiveness.
No expensive PET operation runs unless requested.

Each survey/period always gets reproduction JSON; requested tidy CSV/XLSX and
PNGs are listed only after verification. Workbooks include `Coverage`, `Quality`,
`Methods`, `Provenance` and requested analytical/distribution sheets.
Episode track IDs are exported only with `detailed: true`; licence plates are
not exported. `continueOnError` is explicit, records per-survey errors and
returns partial status/nonzero exit. Default recipes stop on an operational error.

Example expected result: entry direction 1 car count/rate **1 before, 2 after**,
100% rate change over one observed hour in each cohort; complete pedestrian
crossings **1 in each**, median approach-to-entry **1.5 s**, crossing **1.25 s**.
Both source files retain cars and pedestrians.

## MCP registration

For the tool-call JSON for cyclist trajectory lines over a camera background,
see [MCP trajectory export instructions](../README.md#mcp-export-green-cyclist-tracks-over-a-video-background).
The same `export_heatmap` tool supports `kind: "tracks"`, `"volume"` and
`"dwell"`; the default remains `"volume"`. Backgrounds must be inside an
approved input root. Restart/reconnect after updating the server so the MCP
host discovers the extended schema.

Create approved input/output directories first. The service canonicalizes
symlinks/junctions and parent directories. Configure a dedicated output root,
not your whole home directory. It exposes no arbitrary shell/code/FS operation.
Requests are serialized with at most eight admitted jobs; cancellation,
disconnect and shutdown stop owned CPU and browser processes.

Current native VS Code Copilot configuration uses `mcpServers` in workspace
`.mcp.json` or `$COPILOT_HOME/mcp-config.json` (default `~/.copilot/mcp-config.json`):

```json
{
  "mcpServers": {
    "trackbench": {
      "type": "stdio",
      "command": "node",
      "args": [
        "C:\\tools\\trackbench\\automation\\src\\cli.mjs",
        "mcp", "--input-root", "C:\\surveys",
        "--output-root", "C:\\surveys\\exports"
      ]
    }
  }
}
```

Older editor-managed `.vscode/mcp.json` uses `servers`, not `mcpServers`.
Do not assume the formats are interchangeable.
See [current VS Code MCP configuration](https://github.com/microsoft/vscode-docs/blob/main/docs/agents/reference/mcp-configuration.md).

[Copilot SDK](https://docs.github.com/en/copilot/how-tos/copilot-sdk/features/mcp):

```js
const session = await client.createSession({
  mcpServers: {
    trackbench: {
      type: "local", command: "node",
      args: ["C:\\tools\\trackbench\\automation\\src\\cli.mjs", "mcp",
             "--input-root", "C:\\surveys", "--output-root", "C:\\surveys\\exports"],
      tools: ["inspect_survey", "export_heatmap", "analyse_survey",
              "run_monitoring_recipe", "compare_surveys"],
      timeout: 120000
    }
  }
});
```

Host trust/approval is still required. Single-source tools take `{"job": {...}}`;
recipe tools take `{"recipe":"absolute-path.json"}`. MCP analysis requires an
output prefix. Replies are bounded summaries/paths, not tracks, tables or PNG
base64. Files stay local, **but returned metadata is disclosed to the calling
agent**, including a cloud-backed agent. Use appropriate data approvals.
SDK protocol/pixel tests cover all five tools. The optional real-host check
requires dev dependencies, an authenticated Copilot runtime and explicit consent:

```powershell
$env:TB_COPILOT_TEST_APPROVED='1'
npm --prefix automation run test:copilot
```

It uses only synthetic fixture roots and one-shot approvals for the five
TrackBench tools. Shell/repository-reading tools, config discovery and unrelated
MCP servers are excluded. Managed or additional permission requests are rejected,
not bypassed. It checks live tool execution, exact comparison values, decoded
workbooks and PNG pixels, including a heatmap actually executed by the model.

## Validation, limits and release gates

```powershell
npm --prefix automation test
node --test ui\test\*.test.js
cargo test -p trackbench-core -p trackbench-gpkg
npm --prefix powerbi run package
npm --prefix automation run archive
npm --prefix automation run verify-archive
```

Safety caps: 256 MiB CSV, 4 MiB JSON, 5 million points, 1 million grid cells,
16,777,216 output/background pixels, dimension 8192, smoothing 0-6, intensity
0.1-3, 120-second admitted-job timeout. Errors do not drop classes or reduce
resolution. Parsing, edits, calibration, selections, analytical/PET computation,
grids, comparisons and report serialization run in owned child processes with
768 MiB V8 heaps. Cancellation/timeout kills the specific owned process and waits
for exit before releasing the queue; CPU work cannot block the host timer.
Process isolation also avoids Windows V8 worker-thread termination crashes.
These are conservative admission caps, **not a certified maximum performance
envelope**; native buffers and Chromium consume additional memory.
Excel exports reject oversized rows/cells rather than writing invalid workbooks.

Local Windows measurement (Node 24.20.0, pinned Chromium, concurrent validation
load): a synthetic **110,832-point** job produced a 1920x1080 decoded PNG in
about **3.01 s**, with **198 MiB peak Node RSS**. This excludes Chromium child
memory and is not a measurement of the private tracking logs or a maximum limit.

Test fixtures are synthetic. CLI/MCP equivalence, decoded PNG pixels, atomic
no-overwrite, crossings, masks, matched weighted rates, unknown/zero coverage,
independent XLSX decoding and rooted filesystem access are tested. Changed
camera mappings, exact masked-grid denominators and cancellation during
600,000-point parsing are covered. The cancellation check requires termination
within 1.5 seconds and verifies no remaining CPU child plus a subsequent job.
All-platform CI and the real-host check are release gates. Raw decoding is not.
