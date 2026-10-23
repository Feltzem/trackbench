# samples

Survey exports live here and are ignored by git.

The Ward St / Tainui St export (`*tainui*_trajectories.csv`, or a copy at
`samples/trajectories.csv`) runs the check against the DFS Viewer report in
both test suites:

```sh
cargo test -p trackbench-core
node --test ui/test/engine.test.js
```

Point `TB_DFS_SAMPLE` at the export to use another location. Without it, the
check is skipped; set `TB_REQUIRE_SAMPLE=1` to make a missing export fail.
