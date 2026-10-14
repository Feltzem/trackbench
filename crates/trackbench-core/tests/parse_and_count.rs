use trackbench_core::{count_gate, encode, parse_dfs, Gate};

const MINI: &str = include_str!("fixtures/mini.csv");

#[test]
fn parses_mini_fixture() {
    let s = parse_dfs(MINI, "20260611_070000_test.csv").unwrap();
    assert_eq!(s.tracks.len(), 3);
    assert_eq!(s.n_points(), 21 + 21 + 5);
    assert_eq!(s.speed_unit, "kpx/h");
    assert_eq!(s.pos_unit, "px");
    assert!((s.dt - 0.0835).abs() < 1e-6);
    assert_eq!(s.tracks[0].cls, "pedestrian");
    assert_eq!(s.tracks[2].cls, "heavy_vehicle");
    assert_eq!(s.tracks[1].score, 97.0);
    assert_eq!((s.width, s.height), (1920, 1080));
}

#[test]
fn counts_both_directions() {
    let s = parse_dfs(MINI, "mini.csv").unwrap();
    let g = Gate { ax: 50.0, ay: 600.0, bx: 200.0, by: 600.0 };
    let c = count_gate(&s, &g);
    assert_eq!(c.total, 2);
    assert_eq!(c.by_class, vec![("pedestrian".to_string(), 1, 0), ("bicycle".to_string(), 0, 1)]);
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
    assert_eq!(b.len(), off + s.n_points() * (8 + 4 * 3));
}

/// Checks the full Ward St / Tainui St survey against the DFS Viewer report.
/// Put the export at `samples/trajectories.csv` to run it; it is skipped otherwise.
#[test]
fn matches_dfs_viewer_report() {
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../samples/trajectories.csv");
    let Ok(text) = std::fs::read_to_string(path) else {
        eprintln!("skipped: {path} not found");
        return;
    };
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
}
