//! Compact binary hand-off from Rust to the UI.
//!
//! ```text
//! 0      4 bytes   magic "TBK1"
//! 4      u32 LE    header length H
//! 8      H bytes   UTF-8 JSON header
//! pad    zero bytes to the next multiple of 8
//!        f64 LE × N  time (s)
//!        f32 LE × N  image x (px)
//!        f32 LE × N  image y (px)
//!        f32 LE × N  speed (native unit)
//! ```
//!
//! The header carries survey metadata and `tracks: [[id, cls, score, n], …]`.
//! Points are stored track after track in header order.

use crate::Survey;

pub const MAGIC: &[u8; 4] = b"TBK1";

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

pub fn header_json(s: &Survey) -> String {
    let mut h = String::with_capacity(64 + s.tracks.len() * 32);
    h.push_str("{\"format\":1,\"fileName\":");
    json_str(&mut h, &s.file_name);
    h.push_str(",\"speedUnit\":");
    json_str(&mut h, &s.speed_unit);
    h.push_str(",\"posUnit\":");
    json_str(&mut h, &s.pos_unit);
    h.push_str(&format!(
        ",\"dt\":{},\"width\":{},\"height\":{},\"np\":{},\"tracks\":[",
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
        h.push_str(&format!(",{},{}]", json_num(t.score as f64), t.len()));
    }
    h.push_str("]}");
    h
}

/// Encode a survey for the UI.
pub fn encode(s: &Survey) -> Vec<u8> {
    let head = header_json(s);
    let np = s.n_points();
    let mut out = Vec::with_capacity(16 + head.len() + np * 20);
    out.extend_from_slice(MAGIC);
    out.extend_from_slice(&(head.len() as u32).to_le_bytes());
    out.extend_from_slice(head.as_bytes());
    while out.len() % 8 != 0 {
        out.push(0);
    }
    for t in &s.tracks {
        for v in &t.t {
            out.extend_from_slice(&v.to_le_bytes());
        }
    }
    for t in &s.tracks {
        for v in &t.x {
            out.extend_from_slice(&v.to_le_bytes());
        }
    }
    for t in &s.tracks {
        for v in &t.y {
            out.extend_from_slice(&v.to_le_bytes());
        }
    }
    for t in &s.tracks {
        for v in &t.v {
            out.extend_from_slice(&v.to_le_bytes());
        }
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
            tracks: vec![Track {
                id: "7".into(),
                cls: "pedestrian".into(),
                score: 99.0,
                t: vec![1.0, 2.0],
                x: vec![3.0, 4.0],
                y: vec![5.0, 6.0],
                v: vec![7.0, 8.0],
            }],
        };
        let b = encode(&s);
        assert_eq!(&b[0..4], MAGIC);
        let hl = u32::from_le_bytes(b[4..8].try_into().unwrap()) as usize;
        let head = std::str::from_utf8(&b[8..8 + hl]).unwrap();
        assert!(head.contains("\"fileName\":\"a\\\"b.csv\""));
        let off = (8 + hl).div_ceil(8) * 8;
        assert_eq!(b.len(), off + 2 * 8 + 2 * 4 * 3);
        assert_eq!(f64::from_le_bytes(b[off + 8..off + 16].try_into().unwrap()), 2.0);
    }
}
