//! Compact binary hand-off from Rust to the UI.
//!
//! ```text
//! 0      4 bytes   magic "TBK2"
//! 4      u32 LE    header length H
//! 8      H bytes   UTF-8 JSON header
//! pad    zero bytes to the next multiple of 8
//!        f64 LE × N  time (s)
//!        f64 LE × N  world x    } only when header "world" is true
//!        f64 LE × N  world y    }
//!        f32 LE × N  image x (px)
//!        f32 LE × N  image y (px)
//!        f32 LE × N  speed (native unit)
//!        f32 LE × N  total acceleration (native unit)
//!        u16 LE × N  traffic region index + 1, 0 for none } only when header "regions" is non-empty
//! ```
//!
//! The header carries survey metadata and
//! `tracks: [[id, cls, score, n, meta], …]`, where `meta` holds the DFS
//! per-object columns. Points are stored track after track in header order.

use crate::{Survey, TrackMeta};

pub const MAGIC: &[u8; 4] = b"TBK2";

fn json_str(out: &mut String, s: &str) {
    out.push('"');
    for ch in s.chars() {
        match ch {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out.push('"');
}

fn json_num(v: f64) -> String {
    if v.is_finite() {
        format!("{v}")
    } else {
        "null".into()
    }
}

fn json_opt(v: Option<f64>) -> String {
    v.map(json_num).unwrap_or_else(|| "null".into())
}

fn meta_json(out: &mut String, m: &TrackMeta) {
    out.push_str("{\"colour\":");
    json_str(out, &m.colour);
    out.push_str(",\"plate\":");
    json_str(out, &m.plate);
    out.push_str(",\"entryGate\":");
    json_str(out, &m.entry_gate);
    out.push_str(&format!(",\"entryTime\":{}", json_opt(m.entry_time)));
    out.push_str(",\"exitGate\":");
    json_str(out, &m.exit_gate);
    out.push_str(&format!(
        ",\"exitTime\":{},\"dist\":{},\"avgSpeed\":{}}}",
        json_opt(m.exit_time),
        json_opt(m.dist),
        json_opt(m.avg_speed)
    ));
}

pub fn header_json(s: &Survey) -> String {
    let mut h = String::with_capacity(128 + s.tracks.len() * 160);
    h.push_str("{\"format\":2,\"fileName\":");
    json_str(&mut h, &s.file_name);
    h.push_str(",\"speedUnit\":");
    json_str(&mut h, &s.speed_unit);
    h.push_str(",\"posUnit\":");
    json_str(&mut h, &s.pos_unit);
    h.push_str(",\"accUnit\":");
    json_str(&mut h, &s.acc_unit);
    h.push_str(&format!(",\"world\":{},\"regions\":[", s.has_world));
    for (i, r) in s.regions.iter().enumerate() {
        if i > 0 {
            h.push(',');
        }
        json_str(&mut h, r);
    }
    h.push_str(&format!(
        "],\"dt\":{},\"width\":{},\"height\":{},\"np\":{},\"tracks\":[",
        json_num(s.dt),
        s.width,
        s.height,
        s.n_points()
    ));
    for (i, t) in s.tracks.iter().enumerate() {
        if i > 0 {
            h.push(',');
        }
        h.push('[');
        json_str(&mut h, &t.id);
        h.push(',');
        json_str(&mut h, &t.cls);
        h.push_str(&format!(",{},{},", json_num(t.score as f64), t.len()));
        meta_json(&mut h, &t.meta);
        h.push(']');
    }
    h.push_str("]}");
    h
}

/// Write `v`, or `fill` × `n` when `v` does not hold one value per point.
fn put<T: Copy, const W: usize>(out: &mut Vec<u8>, v: &[T], n: usize, fill: T, le: fn(T) -> [u8; W]) {
    if v.len() == n {
        v.iter().for_each(|x| out.extend_from_slice(&le(*x)));
    } else {
        (0..n).for_each(|_| out.extend_from_slice(&le(fill)));
    }
}

/// Encode a survey for the UI.
pub fn encode(s: &Survey) -> Vec<u8> {
    let head = header_json(s);
    let np = s.n_points();
    let mut out = Vec::with_capacity(16 + head.len() + np * 34);
    out.extend_from_slice(MAGIC);
    out.extend_from_slice(&(head.len() as u32).to_le_bytes());
    out.extend_from_slice(head.as_bytes());
    while out.len() % 8 != 0 {
        out.push(0);
    }
    let tr = &s.tracks;
    tr.iter().for_each(|t| put(&mut out, &t.t, t.len(), f64::NAN, f64::to_le_bytes));
    if s.has_world {
        tr.iter().for_each(|t| put(&mut out, &t.wx, t.len(), f64::NAN, f64::to_le_bytes));
        tr.iter().for_each(|t| put(&mut out, &t.wy, t.len(), f64::NAN, f64::to_le_bytes));
    }
    tr.iter().for_each(|t| put(&mut out, &t.x, t.len(), f32::NAN, f32::to_le_bytes));
    tr.iter().for_each(|t| put(&mut out, &t.y, t.len(), f32::NAN, f32::to_le_bytes));
    tr.iter().for_each(|t| put(&mut out, &t.v, t.len(), f32::NAN, f32::to_le_bytes));
    tr.iter().for_each(|t| put(&mut out, &t.acc, t.len(), f32::NAN, f32::to_le_bytes));
    if !s.regions.is_empty() {
        tr.iter().for_each(|t| put(&mut out, &t.reg, t.len(), 0u16, u16::to_le_bytes));
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::Track;

    #[test]
    fn layout_is_aligned() {
        let s = Survey {
            file_name: "a\"b.csv".into(),
            speed_unit: "kpx/h".into(),
            pos_unit: "px".into(),
            dt: 0.0835,
            width: 1920,
            height: 1080,
            acc_unit: "pxs-2".into(),
            has_world: false,
            regions: vec![],
            tracks: vec![Track {
                id: "7".into(),
                cls: "pedestrian".into(),
                score: 99.0,
                t: vec![1.0, 2.0],
                x: vec![3.0, 4.0],
                y: vec![5.0, 6.0],
                v: vec![7.0, 8.0],
                acc: vec![0.5, 0.25],
                ..Default::default()
            }],
        };
        let b = encode(&s);
        assert_eq!(&b[0..4], MAGIC);
        let hl = u32::from_le_bytes(b[4..8].try_into().unwrap()) as usize;
        let head = std::str::from_utf8(&b[8..8 + hl]).unwrap();
        assert!(head.contains("\"fileName\":\"a\\\"b.csv\""));
        let off = (8 + hl).div_ceil(8) * 8;
        assert_eq!(b.len(), off + 2 * 8 + 2 * 4 * 4);
        assert_eq!(f64::from_le_bytes(b[off + 8..off + 16].try_into().unwrap()), 2.0);
        assert_eq!(f32::from_le_bytes(b[off + 16 + 24 + 4..off + 16 + 24 + 8].try_into().unwrap()), 0.25);
    }

    #[test]
    fn optional_blocks_follow_header_flags() {
        let mut t = Track { id: "1".into(), cls: "car".into(), score: 100.0, ..Default::default() };
        t.t = vec![0.0, 1.0, 2.0];
        t.x = vec![1.0; 3];
        t.y = vec![2.0; 3];
        t.v = vec![3.0; 3];
        t.acc = vec![4.0; 3];
        t.wx = vec![1_000_000.5, 1_000_001.5, 1_000_002.5];
        t.wy = vec![5_000_000.25; 3];
        t.reg = vec![0, 1, 2];
        t.meta.entry_gate = "North".into();
        let s = Survey {
            file_name: "w.csv".into(),
            speed_unit: "km/h".into(),
            pos_unit: "m".into(),
            acc_unit: "ms-2".into(),
            has_world: true,
            regions: vec!["Kerb A".into(), "Kerb B".into()],
            dt: 1.0,
            width: 1920,
            height: 1080,
            tracks: vec![t],
        };
        let b = encode(&s);
        let hl = u32::from_le_bytes(b[4..8].try_into().unwrap()) as usize;
        let head = std::str::from_utf8(&b[8..8 + hl]).unwrap();
        assert!(head.contains("\"world\":true,\"regions\":[\"Kerb A\",\"Kerb B\"]"));
        assert!(head.contains("\"entryGate\":\"North\",\"entryTime\":null"));
        let off = (8 + hl).div_ceil(8) * 8;
        assert_eq!(b.len(), off + 3 * 8 * 3 + 3 * 4 * 4 + 3 * 2);
        let wx1 = f64::from_le_bytes(b[off + 24 + 8..off + 24 + 16].try_into().unwrap());
        assert_eq!(wx1, 1_000_001.5);
        let r2 = u16::from_le_bytes(b[b.len() - 2..].try_into().unwrap());
        assert_eq!(r2, 2);
    }
}
