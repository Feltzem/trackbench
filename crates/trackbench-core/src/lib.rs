//! TrackBench core: reads DataFromSky (DFS) "Export Trajectories to CSV" files
//! and runs the gate analysis that the desktop app and its tests rely on.
//!
//! The crate has no dependencies so it builds offline and stays easy to audit.

mod binary;
pub mod gates;
mod parse;

pub use binary::{encode, MAGIC};
pub use gates::{count_gate, crossings, Crossing, Gate, GateCount};
pub use parse::{norm_class, parse_dfs, parse_start_from_name, split_line, ParseError};

/// One tracked object.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Track {
    /// DFS track ID as written in the file.
    pub id: String,
    /// Normalised class, e.g. `pedestrian`, `bicycle`, `heavy_vehicle`.
    pub cls: String,
    /// Detection score in percent.
    pub score: f32,
    /// Per-object DFS columns that TrackBench does not analyse itself.
    pub meta: TrackMeta,
    /// Seconds from the start of the video.
    pub t: Vec<f64>,
    /// Image x in pixels.
    pub x: Vec<f32>,
    /// Image y in pixels.
    pub y: Vec<f32>,
    /// Speed in the file's native unit (see [`Survey::speed_unit`]).
    pub v: Vec<f32>,
    /// Total acceleration in the file's native unit (see [`Survey::acc_unit`]).
    pub acc: Vec<f32>,
    /// World x in [`Survey::pos_unit`]. Empty unless the export has world coordinates.
    pub wx: Vec<f64>,
    /// World y in [`Survey::pos_unit`]. Empty unless the export has world coordinates.
    pub wy: Vec<f64>,
    /// DFS traffic regions per point, as an index into [`Survey::regions`]
    /// plus one. Zero means none. Empty when the file names no regions.
    pub reg: Vec<u16>,
}

/// Per-object columns from the DFS export. Text is empty and numbers are
/// `None` where DFS writes `-` or `Undefined`.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct TrackMeta {
    pub colour: String,
    pub plate: String,
    pub entry_gate: String,
    pub entry_time: Option<f64>,
    pub exit_gate: String,
    pub exit_time: Option<f64>,
    /// DFS "Traveled Dist." in the position unit.
    pub dist: Option<f64>,
    /// DFS "Avg. Speed" in the speed unit.
    pub avg_speed: Option<f64>,
}

impl Track {
    pub fn len(&self) -> usize {
        self.t.len()
    }
    pub fn is_empty(&self) -> bool {
        self.t.is_empty()
    }
    /// Path length in pixels.
    pub fn length_px(&self) -> f64 {
        let mut d = 0.0;
        for j in 1..self.len() {
            let dx = (self.x[j] - self.x[j - 1]) as f64;
            let dy = (self.y[j] - self.y[j - 1]) as f64;
            d += (dx * dx + dy * dy).sqrt();
        }
        d
    }
}

/// A parsed survey.
#[derive(Debug, Clone)]
pub struct Survey {
    pub file_name: String,
    /// Unit of the speed column, e.g. `kpx/h` or `km/h`.
    pub speed_unit: String,
    /// Unit of the first position columns, e.g. `px` or `deg`.
    pub pos_unit: String,
    /// Unit of the acceleration column, e.g. `pxs-2`.
    pub acc_unit: String,
    /// True when tracks carry world coordinates in `wx` and `wy`.
    pub has_world: bool,
    /// Traffic region labels referenced by [`Track::reg`].
    pub regions: Vec<String>,
    /// Median sample interval in seconds.
    pub dt: f64,
    pub width: u32,
    pub height: u32,
    pub tracks: Vec<Track>,
}

impl Survey {
    pub fn n_points(&self) -> usize {
        self.tracks.iter().map(|t| t.len()).sum()
    }
    pub fn time_span(&self) -> (f64, f64) {
        let mut a = f64::INFINITY;
        let mut b = f64::NEG_INFINITY;
        for t in &self.tracks {
            if let (Some(f), Some(l)) = (t.t.first(), t.t.last()) {
                a = a.min(*f);
                b = b.max(*l);
            }
        }
        (a, b)
    }
    /// Number of tracks per class, in first-seen order.
    pub fn class_counts(&self) -> Vec<(String, usize)> {
        let mut out: Vec<(String, usize)> = Vec::new();
        for t in &self.tracks {
            match out.iter_mut().find(|(c, _)| *c == t.cls) {
                Some(e) => e.1 += 1,
                None => out.push((t.cls.clone(), 1)),
            }
        }
        out
    }
}
