## What's new in 0.2.0

- **Corrections.** Merge fragments, split a track at the playhead, or reclassify a track. Corrections form an ordered log in the project. The source CSV never changes.
- **Saved selections.** Name a filter by mode, time, gate order, region, speed, duration, length or quality flag. The active selection narrows every tab, the map and the exports.
- **Review.** Mark interactions, flagged tracks, fragment links and any track as Open, Confirmed, Rejected or Noted, with a note, reviewer and time.
- **Ground calibration.** Fit a standard or fisheye lens from traced lines, then place control points to map tracks to ground positions in NZTM2000. Each point shows its error and its held-out error. The map view uses an orthophoto.
- **Speeds and safety on the ground.** Speeds come from smoothed ground paths in km/h. Post-encroachment time is measured in ground cells.
- **GIS export.** GeoPackage (desktop app) and GeoJSON layers for tracks, gate crossings, interactions, gates, regions and control points.
- **Movement quality.** Observed movement categories, origin–destination, routes and candidate track fragments.
- **In-app user guide.** Open it from Help › TrackBench User Guide, with F1, or with the ? button.

| File | For |
|---|---|
| `TrackBench_<version>_universal.dmg` | macOS, Apple Silicon and Intel |
| `TrackBench_<version>_x64-setup.exe` | Windows installer |
| `TrackBench_<version>_x64_en-US.msi` | Windows installer for managed deployment |
| `TrackBench-PowerBI-v<version>.pbiviz` | Power BI custom visual |

**macOS:** the app is not notarised. The first time, right-click TrackBench in Applications and choose **Open**.
**Windows:** the installer is unsigned. SmartScreen shows **More info › Run anyway**.
**Power BI:** Visualizations › … › **Import a visual from a file**. Load data with `powerbi/powerquery/Track Points.pq`. See [powerbi/README.md](https://github.com/Feltzem/trackbench/blob/main/powerbi/README.md).
