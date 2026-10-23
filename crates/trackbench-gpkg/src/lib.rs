//! OGC GeoPackage (1.4) writer for the layers the TrackBench UI builds.
//!
//! The UI does all geometry work (camera model, coordinate system) and sends finished
//! layers as JSON. This crate only lays them out as a GeoPackage: the required metadata
//! tables, one feature table per layer, and standard GeoPackage geometry blobs.

use std::path::Path;

use rusqlite::{params, Connection};
use serde::Deserialize;
use serde_json::Value;

/// Coordinate reference system of every layer in the file.
#[derive(Debug, Deserialize)]
pub struct Srs {
    /// EPSG code, or -1 for a local (undefined cartesian) grid.
    pub id: i32,
    pub name: String,
    /// OGC WKT, or "undefined".
    pub wkt: String,
}

#[derive(Debug, Deserialize)]
pub struct Field {
    pub name: String,
    /// TEXT, REAL or INTEGER.
    #[serde(rename = "type")]
    pub kind: String,
}

/// One feature: geometry coordinates and attribute values in field order.
#[derive(Debug, Deserialize)]
pub struct Feature {
    pub g: Value,
    #[serde(default)]
    pub p: Vec<Value>,
}

#[derive(Debug, Deserialize)]
pub struct Layer {
    pub name: String,
    /// POINT, LINESTRING, MULTILINESTRING or POLYGON.
    pub geom: String,
    pub fields: Vec<Field>,
    pub features: Vec<Feature>,
}

#[derive(Debug, Deserialize)]
pub struct Spec {
    pub srs: Srs,
    pub layers: Vec<Layer>,
}

const WGS84_WKT: &str = r#"GEOGCS["WGS 84",DATUM["WGS_1984",SPHEROID["WGS 84",6378137,298.257223563,AUTHORITY["EPSG","7030"]],AUTHORITY["EPSG","6326"]],PRIMEM["Greenwich",0,AUTHORITY["EPSG","8901"]],UNIT["degree",0.0174532925199433,AUTHORITY["EPSG","9122"]],AUTHORITY["EPSG","4326"]]"#;

fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}

fn ident(s: &str) -> Result<String, String> {
    if s.is_empty() || !s.chars().all(|c| c.is_ascii_alphanumeric() || c == '_') {
        return Err(format!("Invalid layer or field name: {s:?}"));
    }
    Ok(format!("\"{s}\""))
}

type Pt = (f64, f64);

fn point(v: &Value) -> Result<Pt, String> {
    let a = v.as_array().filter(|a| a.len() >= 2).ok_or("Expected [x, y]")?;
    match (a[0].as_f64(), a[1].as_f64()) {
        (Some(x), Some(y)) if x.is_finite() && y.is_finite() => Ok((x, y)),
        _ => Err("Coordinates must be finite numbers".into()),
    }
}

fn points(v: &Value) -> Result<Vec<Pt>, String> {
    v.as_array().ok_or("Expected a list of points")?.iter().map(point).collect()
}

fn parts(v: &Value) -> Result<Vec<Vec<Pt>>, String> {
    v.as_array().ok_or("Expected a list of parts")?.iter().map(points).collect()
}

/// GeoPackage geometry blob: "GP" header (little endian, xy envelope) followed by WKB.
pub fn geometry_blob(kind: &str, g: &Value, srs_id: i32) -> Result<(Vec<u8>, [f64; 4]), String> {
    let mut wkb = vec![1u8];
    let put = |w: &mut Vec<u8>, p: &Pt| {
        w.extend_from_slice(&p.0.to_le_bytes());
        w.extend_from_slice(&p.1.to_le_bytes());
    };
    let mut all: Vec<Pt> = Vec::new();
    match kind {
        "POINT" => {
            let p = point(g)?;
            wkb.extend_from_slice(&1u32.to_le_bytes());
            put(&mut wkb, &p);
            all.push(p);
        }
        "LINESTRING" => {
            let ps = points(g)?;
            wkb.extend_from_slice(&2u32.to_le_bytes());
            wkb.extend_from_slice(&(ps.len() as u32).to_le_bytes());
            ps.iter().for_each(|p| put(&mut wkb, p));
            all.extend(ps);
        }
        "POLYGON" => {
            let rings = parts(g)?;
            wkb.extend_from_slice(&3u32.to_le_bytes());
            wkb.extend_from_slice(&(rings.len() as u32).to_le_bytes());
            for mut r in rings {
                if r.first() != r.last() {
                    r.push(r[0]); // rings close on their first point
                }
                wkb.extend_from_slice(&(r.len() as u32).to_le_bytes());
                r.iter().for_each(|p| put(&mut wkb, p));
                all.extend(r);
            }
        }
        "MULTILINESTRING" => {
            let ls = parts(g)?;
            wkb.extend_from_slice(&5u32.to_le_bytes());
            wkb.extend_from_slice(&(ls.len() as u32).to_le_bytes());
            for l in ls {
                wkb.push(1);
                wkb.extend_from_slice(&2u32.to_le_bytes());
                wkb.extend_from_slice(&(l.len() as u32).to_le_bytes());
                l.iter().for_each(|p| put(&mut wkb, p));
                all.extend(l);
            }
        }
        other => return Err(format!("Unsupported geometry type {other}")),
    }
    if all.is_empty() {
        return Err("Empty geometry".into());
    }
    let mut env = [f64::INFINITY, f64::NEG_INFINITY, f64::INFINITY, f64::NEG_INFINITY];
    for p in &all {
        env = [env[0].min(p.0), env[1].max(p.0), env[2].min(p.1), env[3].max(p.1)];
    }
    let mut blob = vec![b'G', b'P', 0, 0b0000_0011];
    blob.extend_from_slice(&srs_id.to_le_bytes());
    env.iter().for_each(|v| blob.extend_from_slice(&v.to_le_bytes()));
    blob.extend_from_slice(&wkb);
    Ok((blob, env))
}

/// Write `spec` to a new GeoPackage at `path`, replacing any file there.
pub fn write(path: &Path, spec: &Spec) -> Result<(), String> {
    if path.exists() {
        std::fs::remove_file(path).map_err(err)?;
    }
    let mut db = Connection::open(path).map_err(err)?;
    db.execute_batch(
        "PRAGMA application_id = 1196444487;
         PRAGMA user_version = 10400;
         CREATE TABLE gpkg_spatial_ref_sys (srs_name TEXT NOT NULL, srs_id INTEGER PRIMARY KEY, organization TEXT NOT NULL,
           organization_coordsys_id INTEGER NOT NULL, definition TEXT NOT NULL, description TEXT);
         CREATE TABLE gpkg_contents (table_name TEXT NOT NULL PRIMARY KEY, data_type TEXT NOT NULL, identifier TEXT UNIQUE,
           description TEXT DEFAULT '', last_change DATETIME NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
           min_x DOUBLE, min_y DOUBLE, max_x DOUBLE, max_y DOUBLE, srs_id INTEGER,
           CONSTRAINT fk_gc_r_srs_id FOREIGN KEY (srs_id) REFERENCES gpkg_spatial_ref_sys(srs_id));
         CREATE TABLE gpkg_geometry_columns (table_name TEXT NOT NULL, column_name TEXT NOT NULL, geometry_type_name TEXT NOT NULL,
           srs_id INTEGER NOT NULL, z TINYINT NOT NULL, m TINYINT NOT NULL,
           CONSTRAINT pk_geom_cols PRIMARY KEY (table_name, column_name), CONSTRAINT uk_gc_table_name UNIQUE (table_name),
           CONSTRAINT fk_gc_tn FOREIGN KEY (table_name) REFERENCES gpkg_contents(table_name),
           CONSTRAINT fk_gc_srs FOREIGN KEY (srs_id) REFERENCES gpkg_spatial_ref_sys (srs_id));",
    )
    .map_err(err)?;
    let tx = db.transaction().map_err(err)?;
    {
        let mut srs = tx.prepare("INSERT OR REPLACE INTO gpkg_spatial_ref_sys VALUES (?1, ?2, ?3, ?4, ?5, ?6)").map_err(err)?;
        srs.execute(params!["Undefined cartesian SRS", -1, "NONE", -1, "undefined", "undefined cartesian coordinate reference system"]).map_err(err)?;
        srs.execute(params!["Undefined geographic SRS", 0, "NONE", 0, "undefined", "undefined geographic coordinate reference system"]).map_err(err)?;
        srs.execute(params!["WGS 84 geodetic", 4326, "EPSG", 4326, WGS84_WKT, "longitude/latitude coordinates in decimal degrees on the WGS 84 spheroid"]).map_err(err)?;
        if spec.srs.id > 0 && spec.srs.id != 4326 {
            srs.execute(params![spec.srs.name, spec.srs.id, "EPSG", spec.srs.id, spec.srs.wkt, spec.srs.name]).map_err(err)?;
        } else if spec.srs.id == -1 {
            srs.execute(params![spec.srs.name, -1, "NONE", -1, "undefined", spec.srs.name]).map_err(err)?;
        }
    }
    for layer in &spec.layers {
        let table = ident(&layer.name)?;
        let mut cols = vec!["fid INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL".to_string(), format!("geom {}", layer.geom)];
        for f in &layer.fields {
            let kind = match f.kind.as_str() {
                "TEXT" | "REAL" | "INTEGER" => f.kind.as_str(),
                k => return Err(format!("Unsupported field type {k}")),
            };
            cols.push(format!("{} {kind}", ident(&f.name)?));
        }
        tx.execute_batch(&format!("CREATE TABLE {table} ({});", cols.join(", "))).map_err(err)?;
        let names: Vec<String> = std::iter::once("geom".to_string()).chain(layer.fields.iter().map(|f| ident(&f.name).unwrap())).collect();
        let marks: Vec<String> = (1..=names.len()).map(|i| format!("?{i}")).collect();
        let mut ins = tx.prepare(&format!("INSERT INTO {table} ({}) VALUES ({})", names.join(", "), marks.join(", "))).map_err(err)?;
        let mut env = [f64::INFINITY, f64::NEG_INFINITY, f64::INFINITY, f64::NEG_INFINITY];
        for feat in &layer.features {
            let (blob, e) = geometry_blob(&layer.geom, &feat.g, spec.srs.id).map_err(|m| format!("{}: {m}", layer.name))?;
            env = [env[0].min(e[0]), env[1].max(e[1]), env[2].min(e[2]), env[3].max(e[3])];
            let mut vals: Vec<rusqlite::types::Value> = vec![rusqlite::types::Value::Blob(blob)];
            for (i, f) in layer.fields.iter().enumerate() {
                let v = feat.p.get(i).unwrap_or(&Value::Null);
                vals.push(match (f.kind.as_str(), v) {
                    (_, Value::Null) => rusqlite::types::Value::Null,
                    ("INTEGER", v) => v.as_i64().map(rusqlite::types::Value::Integer).unwrap_or(rusqlite::types::Value::Null),
                    ("REAL", v) => v.as_f64().filter(|x| x.is_finite()).map(rusqlite::types::Value::Real).unwrap_or(rusqlite::types::Value::Null),
                    (_, Value::String(s)) => rusqlite::types::Value::Text(s.clone()),
                    (_, v) => rusqlite::types::Value::Text(v.to_string()),
                });
            }
            ins.execute(rusqlite::params_from_iter(vals)).map_err(err)?;
        }
        let bounds: [Option<f64>; 4] = if layer.features.is_empty() { [None; 4] } else { [Some(env[0]), Some(env[2]), Some(env[1]), Some(env[3])] };
        tx.execute(
            "INSERT INTO gpkg_contents (table_name, data_type, identifier, min_x, min_y, max_x, max_y, srs_id) VALUES (?1, 'features', ?1, ?2, ?3, ?4, ?5, ?6)",
            params![layer.name, bounds[0], bounds[1], bounds[2], bounds[3], spec.srs.id],
        )
        .map_err(err)?;
        tx.execute("INSERT INTO gpkg_geometry_columns VALUES (?1, 'geom', ?2, ?3, 0, 0)", params![layer.name, layer.geom, spec.srs.id]).map_err(err)?;
    }
    tx.commit().map_err(err)
}

/// Parse the UI's JSON and write the GeoPackage.
pub fn write_json(path: &Path, json: &[u8]) -> Result<(), String> {
    let spec: Spec = serde_json::from_slice(json).map_err(|e| format!("Invalid GIS export: {e}"))?;
    write(path, &spec)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn writes_readable_geopackage() {
        let dir = std::env::temp_dir().join(format!("tb-gpkg-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("t.gpkg");
        let json = br#"{"srs":{"id":2193,"name":"NZGD2000 / New Zealand Transverse Mercator 2000","wkt":"PROJCS[\"NZTM\"]"},
          "layers":[
            {"name":"tracks","geom":"MULTILINESTRING","fields":[{"name":"track_id","type":"TEXT"},{"name":"length_m","type":"REAL"}],
             "features":[{"g":[[[1757000,5920000],[1757010,5920005]],[[1757012,5920006],[1757020,5920010]]],"p":["7",22.5]}]},
            {"name":"crossings","geom":"POINT","fields":[{"name":"n","type":"INTEGER"}],"features":[{"g":[1757005,5920002],"p":[3]}]},
            {"name":"regions","geom":"POLYGON","fields":[],"features":[{"g":[[[0,0],[10,0],[10,10]]]}]}
          ]}"#;
        write_json(&path, json).unwrap();
        let db = Connection::open(&path).unwrap();
        let app: i64 = db.query_row("PRAGMA application_id", [], |r| r.get(0)).unwrap();
        assert_eq!(app, 0x47504B47);
        let n: i64 = db.query_row("SELECT count(*) FROM gpkg_contents", [], |r| r.get(0)).unwrap();
        assert_eq!(n, 3);
        let (blob, id, len): (Vec<u8>, String, f64) = db.query_row("SELECT geom, track_id, length_m FROM tracks", [], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?))).unwrap();
        assert_eq!((&blob[0..2], blob[3]), (&b"GP"[..], 3));
        assert_eq!(i32::from_le_bytes(blob[4..8].try_into().unwrap()), 2193);
        assert_eq!(f64::from_le_bytes(blob[8..16].try_into().unwrap()), 1757000.0);
        assert_eq!(u32::from_le_bytes(blob[41..45].try_into().unwrap()), 5, "multilinestring");
        assert_eq!((id.as_str(), len), ("7", 22.5));
        let ring: Vec<u8> = db.query_row("SELECT geom FROM regions", [], |r| r.get(0)).unwrap();
        assert_eq!(u32::from_le_bytes(ring[49..53].try_into().unwrap()), 4, "ring closed");
        let (minx, srs): (f64, i64) = db.query_row("SELECT min_x, srs_id FROM gpkg_contents WHERE table_name='crossings'", [], |r| Ok((r.get(0)?, r.get(1)?))).unwrap();
        assert_eq!((minx, srs), (1757005.0, 2193));
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn rejects_unsafe_names() {
        let spec = Spec { srs: Srs { id: -1, name: "local".into(), wkt: "undefined".into() }, layers: vec![Layer { name: "x; DROP".into(), geom: "POINT".into(), fields: vec![], features: vec![] }] };
        let path = std::env::temp_dir().join(format!("tb-gpkg-bad-{}.gpkg", std::process::id()));
        assert!(write(&path, &spec).is_err());
        std::fs::remove_file(&path).ok();
    }
}
