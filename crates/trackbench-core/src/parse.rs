//! Parser for the DFS Viewer export "Analysis › Export Trajectories to CSV".
//!
//! Layout, as written by DFS Viewer:
//!
//! ```text
//! Track ID; Type; Colour; Licence Plate; Score [%]; Entry Gate; Entry Time [s]; Exit Gate;
//! Exit Time [s]; Traveled Dist. [px]; Avg. Speed [kpx/h]; Trajectory(x [px]; y [px];
//! Speed [kpx/h]; Total Acc. [pxs-2]; Time [s]; Traffic Regions(list); )
//! 92; Pedestrian; Undefined; Undefined; 100; - ; - ; - ; - ; 1651.63; 325.12; 33.73; 924.99; ...
//! ```
//!
//! Each row holds the fixed per-object columns followed by repeating groups of
//! per-frame values. The header lists six per-frame fields, but files exported
//! with image coordinates carry eight: `x, y, speed, acc, time, image x, image y,
//! "regions"`. The group size is found from the first quoted field. An export
//! made without traffic regions has five per-frame fields and no quoted field;
//! its group size comes from the header.
//!
//! When the first position columns are not pixels (metres or degrees from a
//! georegistered export), they are kept as world coordinates beside the image
//! coordinates.

use crate::{Survey, Track, TrackMeta};
use std::fmt;

#[derive(Debug, Clone, PartialEq)]
pub enum ParseError {
    Empty,
    NoTrajectoryColumn,
    NoTracks,
    NoImageCoordinates(String),
}

impl fmt::Display for ParseError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            ParseError::Empty => write!(f, "This file has no trajectory rows."),
            ParseError::NoTrajectoryColumn => write!(
                f,
                "No \"Trajectory(\" column found. Export from DFS Viewer with Analysis › Export Trajectories to CSV."
            ),
            ParseError::NoTracks => write!(f, "No trajectories could be read from this file."),
            ParseError::NoImageCoordinates(u) => write!(
                f,
                "This export has positions in {u} but no image coordinates. Re-export with image coordinates in pixels."
            ),
        }
    }
}

impl std::error::Error for ParseError {}

/// Split on `delim`, ignoring delimiters inside double quotes. Quotes are kept.
pub fn split_line(line: &str, delim: char) -> Vec<&str> {
    if !line.contains('"') {
        return line.split(delim).collect();
    }
    let mut out = Vec::new();
    let mut start = 0;
    let mut quoted = false;
    for (i, ch) in line.char_indices() {
        if ch == '"' {
            quoted = !quoted;
        } else if ch == delim && !quoted {
            out.push(&line[start..i]);
            start = i + ch.len_utf8();
        }
    }
    out.push(&line[start..]);
    out
}

/// Map DFS class names to stable snake_case keys.
pub fn norm_class(s: &str) -> String {
    let mut k = String::with_capacity(s.len());
    let mut last_us = false;
    for ch in s.trim().chars() {
        if ch.is_whitespace() || ch == '-' {
            if !last_us && !k.is_empty() {
                k.push('_');
                last_us = true;
            }
        } else {
            k.extend(ch.to_lowercase());
            last_us = false;
        }
    }
    while k.ends_with('_') {
        k.pop();
    }
    match k.as_str() {
        "" => "undefined".into(),
        "person" | "pedestrians" => "pedestrian".into(),
        "bike" | "cyclist" => "bicycle".into(),
        "scooter" | "escooter" => "e_scooter".into(),
        "truck" | "heavy" => "heavy_vehicle".into(),
        "van" | "medium" | "light_goods_vehicle" => "medium_vehicle".into(),
        _ => k,
    }
}

fn num(s: &str) -> f64 {
    let s = s.trim();
    s.parse::<f64>()
        .or_else(|_| s.replace(',', ".").parse::<f64>())
        .unwrap_or(f64::NAN)
}

/// Empty for DFS placeholders (`-`, `Undefined`), else the trimmed text.
fn text_field(s: Option<&&str>) -> String {
    let s = s.map(|s| s.trim().trim_matches('"').trim()).unwrap_or("");
    if s == "-" || s.eq_ignore_ascii_case("undefined") {
        String::new()
    } else {
        s.to_string()
    }
}

fn opt_num(s: Option<&&str>) -> Option<f64> {
    s.map(|s| num(s)).filter(|v| v.is_finite())
}

/// Read `YYYYMMDD_HHMMSS` from a DFS file name, e.g.
/// `20260611_070000_B094_..._ffmpeg_mp4.csv` → (`2026-06-11`, `07:00:00`).
pub fn parse_start_from_name(name: &str) -> Option<(String, String)> {
    let b = name.as_bytes();
    if b.len() < 15 {
        return None;
    }
    for i in 0..=b.len() - 15 {
        let d = &b[i..i + 8];
        let sep = b[i + 8];
        let t = &b[i + 9..i + 15];
        if d.iter().all(u8::is_ascii_digit)
            && t.iter().all(u8::is_ascii_digit)
            && matches!(sep, b'_' | b'-' | b'T' | b' ')
            && d[0] == b'2'
            && d[1] == b'0'
        {
            let s = |r: &[u8]| String::from_utf8_lossy(r).into_owned();
            return Some((
                format!("{}-{}-{}", s(&d[0..4]), s(&d[4..6]), s(&d[6..8])),
                format!("{}:{}:{}", s(&t[0..2]), s(&t[2..4]), s(&t[4..6])),
            ));
        }
    }
    None
}

fn unit_after(head: &str, key: &str) -> Option<String> {
    let lower = head.to_lowercase();
    let pos = lower.find(&key.to_lowercase())?;
    let rest = &head[pos + key.len()..];
    let rest = rest.trim_start();
    let rest = rest.strip_prefix('[')?;
    let end = rest.find(']')?;
    Some(rest[..end].trim().to_string())
}

/// Parse a DFS trajectory CSV.
pub fn parse_dfs(text: &str, file_name: &str) -> Result<Survey, ParseError> {
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    let mut lines = text.lines().filter(|l| !l.trim().is_empty());
    let header = lines.next().ok_or(ParseError::Empty)?;
    let delim = if header.matches(';').count() >= header.matches(',').count() { ';' } else { ',' };
    let htok: Vec<&str> = split_line(header, delim).into_iter().map(str::trim).collect();
    let fixed = htok
        .iter()
        .position(|t| t.to_lowercase().starts_with("trajectory"))
        .ok_or(ParseError::NoTrajectoryColumn)?;
    let traj_head = htok[fixed..].join(";");
    let speed_unit = unit_after(&traj_head, "Speed").unwrap_or_else(|| "kpx/h".into());
    let pos_unit = unit_after(&traj_head, "x").unwrap_or_else(|| "px".into());
    let acc_unit = unit_after(&traj_head, "Acc.").unwrap_or_else(|| "pxs-2".into());
    let find = |names: &[&str]| htok.iter().position(|t| names.iter().any(|n| t.to_lowercase().starts_with(n)));
    let i_id = find(&["track id"]).unwrap_or(0);
    let i_type = find(&["type"]).unwrap_or(1);
    let i_score = find(&["score"]);
    let i_colour = find(&["colour", "color"]);
    let i_plate = find(&["licence plate", "license plate"]);
    let i_entry_gate = find(&["entry gate"]);
    let i_entry_time = find(&["entry time"]);
    let i_exit_gate = find(&["exit gate"]);
    let i_exit_time = find(&["exit time"]);
    let i_dist = find(&["traveled dist", "travelled dist"]);
    let i_avg = find(&["avg. speed", "avg speed", "average speed"]);
    let world = !pos_unit.to_lowercase().contains("px");

    let mut k = 0usize;
    let mut tracks = Vec::new();
    let mut dts = Vec::new();
    let mut regions: Vec<String> = Vec::new();
    let (mut max_x, mut max_y) = (0f32, 0f32);

    for line in lines {
        let mut f: Vec<&str> = split_line(line, delim).into_iter().map(str::trim).collect();
        while f.last().is_some_and(|s| s.is_empty()) {
            f.pop();
        }
        if f.len() <= fixed {
            continue;
        }
        if k == 0 {
            k = (fixed..f.len()).find(|&i| f[i].starts_with('"')).map(|i| i - fixed + 1).unwrap_or(0);
            if k == 0 || (f.len() - fixed) % k != 0 {
                // No quoted regions field. An export without traffic regions lists
                // five per-frame fields in its header and carries five per point.
                let head_fields = htok[fixed..].iter().filter(|t| !t.is_empty() && **t != ")").count();
                k = if head_fields == 5 && (f.len() - fixed) % 5 == 0 {
                    5
                } else if (f.len() - fixed) % 8 == 0 {
                    8
                } else {
                    6
                };
            }
        }
        let n = (f.len() - fixed) / k;
        if n < 2 {
            continue;
        }
        let has_img = k >= 8;
        let keep_world = has_img && world;
        let field = |i: Option<usize>| i.and_then(|i| f.get(i));
        let mut tr = Track {
            id: f.get(i_id).copied().unwrap_or("").to_string(),
            cls: norm_class(f.get(i_type).copied().unwrap_or("")),
            score: field(i_score).map(|s| num(s) as f32).unwrap_or(100.0),
            meta: TrackMeta {
                colour: text_field(field(i_colour)),
                plate: text_field(field(i_plate)),
                entry_gate: text_field(field(i_entry_gate)),
                entry_time: opt_num(field(i_entry_time)),
                exit_gate: text_field(field(i_exit_gate)),
                exit_time: opt_num(field(i_exit_time)),
                dist: opt_num(field(i_dist)),
                avg_speed: opt_num(field(i_avg)),
            },
            t: Vec::with_capacity(n),
            x: Vec::with_capacity(n),
            y: Vec::with_capacity(n),
            v: Vec::with_capacity(n),
            acc: Vec::with_capacity(n),
            wx: Vec::with_capacity(if keep_world { n } else { 0 }),
            wy: Vec::with_capacity(if keep_world { n } else { 0 }),
            reg: Vec::with_capacity(n),
        };
        for i in 0..n {
            let b = fixed + i * k;
            let x = num(if has_img { f[b + 5] } else { f[b] }) as f32;
            let y = num(if has_img { f[b + 6] } else { f[b + 1] }) as f32;
            max_x = max_x.max(x);
            max_y = max_y.max(y);
            tr.x.push(x);
            tr.y.push(y);
            tr.v.push(num(f[b + 2]) as f32);
            tr.acc.push(num(f[b + 3]) as f32);
            tr.t.push(num(f[b + 4]));
            if keep_world {
                tr.wx.push(num(f[b]));
                tr.wy.push(num(f[b + 1]));
            }
            let r = if k == 5 { "" } else { f[b + k - 1].trim_matches('"').trim() };
            tr.reg.push(if r.is_empty() || r == "-" {
                0
            } else {
                match regions.iter().position(|x| x == r) {
                    Some(j) => j as u16 + 1,
                    None => {
                        regions.push(r.to_string());
                        regions.len() as u16
                    }
                }
            });
        }
        if dts.len() < 400 {
            dts.push(tr.t[1] - tr.t[0]);
        }
        tracks.push(tr);
    }
    if tracks.is_empty() {
        return Err(ParseError::NoTracks);
    }
    if k < 8 && world {
        return Err(ParseError::NoImageCoordinates(pos_unit));
    }
    if regions.is_empty() {
        for tr in &mut tracks {
            tr.reg = Vec::new();
        }
    }
    dts.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    let dt = dts.get(dts.len() / 2).copied().filter(|d| *d > 0.0).unwrap_or(1.0 / 12.0);
    tracks.sort_by(|a, b| a.t[0].partial_cmp(&b.t[0]).unwrap_or(std::cmp::Ordering::Equal));

    // DFS exports from 1080p video; larger frames are rounded up to 16 px.
    let (width, height) = if max_x > 1920.0 || max_y > 1080.0 {
        (((max_x / 16.0).ceil() * 16.0) as u32, ((max_y / 16.0).ceil() * 16.0) as u32)
    } else {
        (1920, 1080)
    };
    Ok(Survey {
        file_name: file_name.to_string(),
        speed_unit,
        pos_unit,
        acc_unit,
        has_world: world,
        regions,
        dt,
        width,
        height,
        tracks,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn split_respects_quotes() {
        assert_eq!(split_line(r#"a; "b; c"; d"#, ';'), vec!["a", r#" "b; c""#, " d"]);
    }

    #[test]
    fn class_names() {
        assert_eq!(norm_class("Pedestrian"), "pedestrian");
        assert_eq!(norm_class(" Heavy Vehicle "), "heavy_vehicle");
        assert_eq!(norm_class("Medium-Vehicle"), "medium_vehicle");
        assert_eq!(norm_class(""), "undefined");
    }

    #[test]
    fn five_field_export_without_regions() {
        let csv = "Track ID; Type; Colour; Licence Plate; Entry Gate; Entry Time [s]; Exit Gate; Exit Time [s]; Traveled Dist. [px]; Avg. Speed [kpx/h]; Trajectory(x [px]; y [px]; Speed [kpx/h]; Total Acc. [pxs-2]; Time [s]; )\n\
49; Pedestrian; Black; Undefined; - ; - ; - ; - ; 793.73; 56.5; 994.60; 450.20; 135.8; 21.1; 562.00; 996.20; 449.90; 135.1; 19.6; 562.04; 997.80; 449.60; 134.2; 21.0; 562.08; \n";
        let s = parse_dfs(csv, "20261029.csv").unwrap();
        assert_eq!(s.tracks.len(), 1);
        let t = &s.tracks[0];
        assert_eq!(t.x, vec![994.6, 996.2, 997.8]);
        assert_eq!(t.y, vec![450.2, 449.9, 449.6]);
        assert_eq!(t.t, vec![562.00, 562.04, 562.08]);
        assert!(t.reg.iter().all(|&r| r == 0));
    }

    #[test]
    fn start_from_name() {
        assert_eq!(
            parse_start_from_name("20260611_070000_B094_B8A44F69D74B_ffmpeg_mp4.csv"),
            Some(("2026-06-11".into(), "07:00:00".into()))
        );
        assert_eq!(parse_start_from_name("survey.csv"), None);
    }
}
