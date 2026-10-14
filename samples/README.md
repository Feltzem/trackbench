# samples

Survey exports live here and are ignored by git.

Copy the Ward St / Tainui St export to `samples/trajectories.csv` to run the
check against the DFS Viewer report:

```sh
cargo test -p trackbench-core
```

Without the file, `matches_dfs_viewer_report` prints `skipped` and passes.
