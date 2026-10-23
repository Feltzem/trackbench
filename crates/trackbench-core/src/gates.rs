//! Gate crossings, matching DFS Viewer neutral gates.
//!
//! `ui/js/engine.js` is the analysis engine for the app and the Power BI visual.
//! This module mirrors its `crossTrack` so the Rust tests can check counts
//! against the DFS Viewer report and against the shared fixture expectations.
//!
//! A gate is a line segment from `a` to `b` in image pixels. Direction 1 is a
//! crossing towards the side the normal `(-dy, dx)` points to (screen
//! coordinates, y down). Direction 2 is the opposite way.

use crate::{Survey, Track};

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Gate {
    pub ax: f32,
    pub ay: f32,
    pub bx: f32,
    pub by: f32,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Crossing {
    /// Index of the segment start point.
    pub seg: usize,
    /// Position along the segment, 0..1.
    pub frac: f64,
    /// Interpolated video time in seconds.
    pub t: f64,
    /// 1 or 2.
    pub dir: u8,
    /// Interpolated native speed.
    pub v: f64,
}

/// Every crossing of `gate` by `track`, in time order.
pub fn crossings(track: &Track, g: &Gate) -> Vec<Crossing> {
    let mut out = Vec::new();
    let (gx0, gx1) = (g.ax.min(g.bx) as f64, g.ax.max(g.bx) as f64);
    let (gy0, gy1) = (g.ay.min(g.by) as f64, g.ay.max(g.by) as f64);
    let (sx, sy) = ((g.bx - g.ax) as f64, (g.by - g.ay) as f64);
    for j in 0..track.len().saturating_sub(1) {
        let (px, py) = (track.x[j] as f64, track.y[j] as f64);
        let (qx, qy) = (track.x[j + 1] as f64, track.y[j + 1] as f64);
        if (px < gx0 && qx < gx0) || (px > gx1 && qx > gx1) || (py < gy0 && qy < gy0) || (py > gy1 && qy > gy1) {
            continue;
        }
        let (rx, ry) = (qx - px, qy - py);
        let den = rx * sy - ry * sx;
        if den == 0.0 {
            continue;
        }
        let (ax, ay) = (g.ax as f64 - px, g.ay as f64 - py);
        let t = (ax * sy - ay * sx) / den;
        let u = (ax * ry - ay * rx) / den;
        if (0.0..1.0).contains(&t) && (0.0..=1.0).contains(&u) {
            // Side of the segment end; never zero because t < 1.
            let side = sx * (qy - g.ay as f64) - sy * (qx - g.ax as f64);
            let tt = track.t[j] + t * (track.t[j + 1] - track.t[j]);
            let v = track.v[j] as f64 + t * (track.v[j + 1] as f64 - track.v[j] as f64);
            out.push(Crossing { seg: j, frac: t, t: tt, dir: if side > 0.0 { 1 } else { 2 }, v });
        }
    }
    out
}

/// Count per class and direction, each object once at its first crossing.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct GateCount {
    /// (class, dir 1, dir 2)
    pub by_class: Vec<(String, usize, usize)>,
    pub total: usize,
}

impl GateCount {
    pub fn class_total(&self, cls: &str) -> usize {
        self.by_class.iter().find(|(c, _, _)| c == cls).map(|(_, a, b)| a + b).unwrap_or(0)
    }
}

pub fn count_gate(s: &Survey, g: &Gate) -> GateCount {
    let mut gc = GateCount::default();
    for tr in &s.tracks {
        if let Some(first) = crossings(tr, g).first() {
            gc.total += 1;
            let e = match gc.by_class.iter_mut().position(|(c, _, _)| *c == tr.cls) {
                Some(i) => &mut gc.by_class[i],
                None => {
                    gc.by_class.push((tr.cls.clone(), 0, 0));
                    gc.by_class.last_mut().unwrap()
                }
            };
            if first.dir == 1 {
                e.1 += 1
            } else {
                e.2 += 1
            }
        }
    }
    gc
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tr(pts: &[(f32, f32)]) -> Track {
        Track {
            id: "1".into(),
            cls: "pedestrian".into(),
            score: 100.0,
            t: (0..pts.len()).map(|i| i as f64).collect(),
            x: pts.iter().map(|p| p.0).collect(),
            y: pts.iter().map(|p| p.1).collect(),
            v: vec![10.0; pts.len()],
            ..Default::default()
        }
    }

    #[test]
    fn direction_follows_normal() {
        // Gate along +x; normal (-0, 10) points down the screen (+y).
        let g = Gate { ax: 0.0, ay: 0.0, bx: 10.0, by: 0.0 };
        let down = crossings(&tr(&[(5.0, -5.0), (5.0, 5.0)]), &g);
        let up = crossings(&tr(&[(5.0, 5.0), (5.0, -5.0)]), &g);
        assert_eq!(down.len(), 1);
        assert_eq!(down[0].dir, 1);
        assert_eq!(up[0].dir, 2);
        assert!((down[0].t - 0.5).abs() < 1e-9);
    }

    #[test]
    fn point_on_gate_keeps_direction() {
        let g = Gate { ax: 0.0, ay: 0.0, bx: 10.0, by: 0.0 };
        let c = crossings(&tr(&[(5.0, -5.0), (5.0, 0.0), (5.0, 5.0)]), &g);
        assert_eq!(c.len(), 1);
        assert_eq!(c[0].dir, 1);
    }

    #[test]
    fn misses_and_loops() {
        let g = Gate { ax: 0.0, ay: 0.0, bx: 10.0, by: 0.0 };
        assert!(crossings(&tr(&[(15.0, -5.0), (15.0, 5.0)]), &g).is_empty());
        let back = tr(&[(5.0, -5.0), (5.0, 5.0), (6.0, -5.0)]);
        assert_eq!(crossings(&back, &g).len(), 2);
    }
}
