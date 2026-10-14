"""Build test/rows.json (long format, like the Track Points query) from samples/trajectories.csv."""
import json, pathlib
root = pathlib.Path(__file__).resolve().parents[2]
lines = (root / "samples" / "trajectories.csv").read_text(encoding="utf-8-sig").splitlines()[1:]
start = 7 * 3600  # 07:00:00, from the DFS file name
out = []
for line in lines:
    f = [x.strip() for x in line.split(";")]
    if f[-1] == "":
        f = f[:-1]
    pts = f[11:]
    for i in range(len(pts) // 8):
        b = i * 8
        out.append([f[0], f[1], round(start + float(pts[b + 4]), 3), float(pts[b + 5]), float(pts[b + 6]), float(pts[b + 2]), float(f[4])])
(pathlib.Path(__file__).parent / "rows.json").write_text(json.dumps(out))
print(len(out), "rows")
