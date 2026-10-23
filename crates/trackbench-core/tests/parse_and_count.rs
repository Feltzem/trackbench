use std::path::PathBuf;

use serde_json::Value;
use trackbench_core::{count_gate, encode, parse_dfs, Gate, Survey};

const MINI: &str = include_str!("fixtures/mini.csv");
const EXPECTED: &str = include_str!("fixtures/expected.json");

fn fixture(file: &str) -> String {
    std::fs::read_to_string(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures").join(file)).unwrap()
}

fn close(a: f64, b: f64) -> bool {
    (a - b).abs() <= 1e-6 * b.abs().max(1.0)
}

fn check_meta(s: &Survey, id: &str, want: &Value) {
    let m = &s.tracks.iter().find(|t| t.id == id).unwrap().meta;
    let text = |k: &str| want[k].as_str().unwrap().to_string();
    assert_eq!(m.colour, text("colour"), "{id} colour");
    assert_eq!(m.plate, text("plate"), "{id} plate");
    assert_eq!(m.entry_gate, text("entryGate"), "{id} entry gate");
    assert_eq!(m.exit_gate, text("exitGate"), "{id} exit gate");
    assert_eq!(m.entry_time, want["entryTime"].as_f64(), "{id} entry time");
    assert_eq!(m.exit_time, want["exitTime"].as_f64(), "{id} exit time");
    assert_eq!(m.dist, want["dist"].as_f64(), "{id} dist");
    assert_eq!(m.avg_speed, want["avgSpeed"].as_f64(), "{id} avg speed");
}

/// The same expectations are checked against the JS parser in ui/test/engine.test.js.
#[test]
fn fixtures_match_shared_expectations() {
    let all: Value = serde_json::from_str(EXPECTED).unwrap();
    for want in all["fixtures"].as_array().unwrap() {
        let file = want["file"].as_str().unwrap();
        let s = parse_dfs(&fixture(file), want["fileName"].as_str().unwrap()).unwrap();
        let strs = |k: &str| want[k].as_array().unwrap().iter().map(|v| v.as_str().unwrap().to_string()).collect::<Vec<_>>();
        assert_eq!(s.tracks.len() as u64, want["tracks"].as_u64().unwrap(), "{file}");
        assert_eq!(s.n_points() as u64, want["points"].as_u64().unwrap(), "{file}");
        assert_eq!(s.speed_unit, want["speedUnit"].as_str().unwrap(), "{file}");
        assert_eq!(s.pos_unit, want["posUnit"].as_str().unwrap(), "{file}");
        assert_eq!(s.acc_unit, want["accUnit"].as_str().unwrap(), "{file}");
        assert_eq!(s.has_world, want["world"].as_bool().unwrap(), "{file}");
        assert_eq!(s.regions, strs("regions"), "{file}");
        assert!(close(s.dt, want["dt"].as_f64().unwrap()), "{file} dt {}", s.dt);
        assert_eq!((s.width as u64, s.height as u64), (want["width"].as_u64().unwrap(), want["height"].as_u64().unwrap()));
        assert_eq!(s.tracks.iter().map(|t| t.id.clone()).collect::<Vec<_>>(), strs("ids"), "{file}");
        assert_eq!(s.tracks.iter().map(|t| t.cls.clone()).collect::<Vec<_>>(), strs("classes"), "{file}");
        let scores: Vec<f64> = want["scores"].as_array().unwrap().iter().map(|v| v.as_f64().unwrap()).collect();
        assert_eq!(s.tracks.iter().map(|t| t.score as f64).collect::<Vec<_>>(), scores, "{file}");
        for (id, m) in want["meta"].as_object().unwrap() {
            check_meta(&s, id, m);
        }
        for p in want["points_check"].as_array().unwrap() {
            let t = s.tracks.iter().find(|t| t.id == p["id"].as_str().unwrap()).unwrap();
            let j = p["j"].as_u64().unwrap() as usize;
            assert!(close(t.t[j], p["t"].as_f64().unwrap()), "{file} t");
            assert!(close(t.x[j] as f64, p["x"].as_f64().unwrap()), "{file} x");
            assert!(close(t.y[j] as f64, p["y"].as_f64().unwrap()), "{file} y");
            assert!(close(t.v[j] as f64, p["v"].as_f64().unwrap()), "{file} v");
            assert!((t.acc[j] as f64 - p["acc"].as_f64().unwrap()).abs() < 1e-6, "{file} acc");
            match p["wx"].as_f64() {
                Some(wx) => {
                    assert_eq!(t.wx[j], wx, "{file} wx");
                    assert_eq!(t.wy[j], p["wy"].as_f64().unwrap(), "{file} wy");
                }
                None => assert!(t.wx.is_empty() && t.wy.is_empty(), "{file} has no world coordinates"),
            }
        }
        match want.get("reg").and_then(Value::as_object) {
            Some(reg) => {
                for (id, r) in reg {
                    let t = s.tracks.iter().find(|t| &t.id == id).unwrap();
                    let r: Vec<u16> = r.as_array().unwrap().iter().map(|v| v.as_u64().unwrap() as u16).collect();
                    assert_eq!(t.reg, r, "{file} regions of {id}");
                }
            }
            None => assert!(s.tracks.iter().all(|t| t.reg.is_empty()), "{file} has no regions"),
        }
        for g in want["gates"].as_array().unwrap() {
            let c: Vec<f32> = g["gate"].as_array().unwrap().iter().map(|v| v.as_f64().unwrap() as f32).collect();
            let gc = count_gate(&s, &Gate { ax: c[0], ay: c[1], bx: c[2], by: c[3] });
            assert_eq!(gc.total as u64, g["total"].as_u64().unwrap(), "{file} gate total");
            let by: Vec<(String, usize, usize)> = g["byClass"]
                .as_array()
                .unwrap()
                .iter()
                .map(|r| (r[0].as_str().unwrap().into(), r[1].as_u64().unwrap() as usize, r[2].as_u64().unwrap() as usize))
                .collect();
            assert_eq!(gc.by_class, by, "{file} gate by class");
        }
    }
}

#[test]
fn rejects_wrong_files() {
    assert!(parse_dfs("", "x.csv").is_err());
    assert!(parse_dfs("a;b;c\n1;2;3\n", "x.csv").is_err());
}

#[test]
fn encodes_all_points() {
    let s = parse_dfs(MINI, "mini.csv").unwrap();
    let b = encode(&s);
    let hl = u32::from_le_bytes(b[4..8].try_into().unwrap()) as usize;
    let off = (8 + hl).div_ceil(8) * 8;
    // No world coordinates or regions: t (f64) plus x, y, speed and acceleration (f32).
    assert_eq!(b.len(), off + s.n_points() * (8 + 4 * 4));
}

/// The DFS Viewer export used for the validation check. `TB_DFS_SAMPLE` names
/// it explicitly; otherwise `samples/trajectories.csv`, then the Ward St /
/// Tainui St export under its DFS file name.
fn validation_sample() -> Option<PathBuf> {
    if let Ok(p) = std::env::var("TB_DFS_SAMPLE") {
        return Some(PathBuf::from(p));
    }
    let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../samples");
    let default = dir.join("trajectories.csv");
    if default.exists() {
        return Some(default);
    }
    let mut named: Vec<PathBuf> = std::fs::read_dir(&dir)
        .ok()?
        .filter_map(|e| e.ok().map(|e| e.path()))
        .filter(|p| {
            let n = p.file_name().map(|n| n.to_string_lossy().to_lowercase()).unwrap_or_default();
            n.contains("tainui") && n.ends_with("_trajectories.csv")
        })
        .collect();
    named.sort();
    named.into_iter().next()
}

/// Checks the full Ward St / Tainui St survey against the DFS Viewer report.
/// Set `TB_REQUIRE_SAMPLE=1` to fail instead of skipping when the export is missing.
#[test]
fn matches_dfs_viewer_report() {
    let Some(path) = validation_sample() else {
        assert!(std::env::var("TB_REQUIRE_SAMPLE").is_err(), "TB_REQUIRE_SAMPLE is set but no validation export was found");
        eprintln!("skipped: no validation export in samples/ (see samples/README.md)");
        return;
    };
    let text = std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{}: {e}", path.display()));
    let s = parse_dfs(&text, "trajectories.csv").unwrap();
    assert_eq!(s.tracks.len(), 795);
    assert_eq!(s.n_points(), 110_832);
    // DFS report: total distance travelled 518229.41 px
    let dist: f64 = s.tracks.iter().map(|t| t.length_px()).sum();
    assert!((dist - 518_229.41).abs() < 1.0, "distance {dist}");
    // Gates traced from the DFS heatmap. DFS counted 185, 148 and 475.
    let cases = [
        (Gate { ax: 143.0, ay: 660.0, bx: 912.0, by: 271.0 }, 184),
        (Gate { ax: 715.0, ay: 588.0, bx: 988.0, by: 868.0 }, 148),
        (Gate { ax: 1323.0, ay: 308.0, bx: 1366.0, by: 444.0 }, 476),
    ];
    for (g, want) in cases {
        assert_eq!(count_gate(&s, &g).total, want);
    }
    eprintln!("checked {}", path.display());
}

/// `mini_world.tbk2` is the encoding the JS decoder is tested against
/// (ui/test/engine.test.js). Run with `TB_UPDATE_GOLDEN=1` after a deliberate format change.
#[test]
fn encoding_matches_golden_file() {
    let s = parse_dfs(&fixture("mini_world.csv"), "mini_world.csv").unwrap();
    let bytes = encode(&s);
    let golden = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/mini_world.tbk2");
    if std::env::var("TB_UPDATE_GOLDEN").is_ok() {
        std::fs::write(&golden, &bytes).unwrap();
    }
    assert!(std::fs::read(&golden).unwrap() == bytes, "encoding differs from {}", golden.display());
}
