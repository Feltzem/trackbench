// TrackBench — gate crossings as a model table, for ordinary Power BI visuals.
//
// 1. In the TrackBench visual, open Setup › "Gates for Power Query" and copy the JSON.
// 2. Create a Text parameter GatesJson and paste the JSON as its value.
// 3. New Source › Blank Query › Advanced Editor › paste this › name it "Gate Crossings".
//
// Uses the same rule as TrackBench and DFS Viewer: a segment crosses a gate when the two
// lines intersect; direction 1 is towards the side the gate's arrow 1 points to.
// IsFirstAtGate = true marks each object's first crossing of a gate. Counting only those
// rows matches the DFS Viewer "each object once" gate count.
//
// Output columns
//   TrackID, Mode, Gate, Direction, DirectionName, Role, Timestamp, Interval15, Speed, IsFirstAtGate
let
    Gates = Json.Document(GatesJson),
    Grouped = Table.Group(#"Track Points", {"TrackID", "Mode"},
        {{"Pts", each Table.Sort(_, {{"PointIndex", Order.Ascending}}), type table}}),

    CrossTrack = (pts as table, g as record) as list =>
        let
            xs = List.Buffer(pts[X]), ys = List.Buffer(pts[Y]),
            ts = List.Buffer(pts[Timestamp]), vs = List.Buffer(pts[Speed]),
            n = List.Count(xs),
            ax = g[ax], ay = g[ay], bx = g[bx], by = g[by],
            sx = bx - ax, sy = by - ay,
            gx0 = List.Min({ax, bx}), gx1 = List.Max({ax, bx}),
            gy0 = List.Min({ay, by}), gy1 = List.Max({ay, by}),
            hits = List.Accumulate({0 .. n - 2}, {}, (acc, j) =>
                let
                    px = xs{j}, py = ys{j}, qx = xs{j + 1}, qy = ys{j + 1},
                    away = (px < gx0 and qx < gx0) or (px > gx1 and qx > gx1)
                        or (py < gy0 and qy < gy0) or (py > gy1 and qy > gy1),
                    rx = qx - px, ry = qy - py,
                    den = rx * sy - ry * sx
                in
                    if away or den = 0 then acc else
                    let
                        ux = ax - px, uy = ay - py,
                        t = (ux * sy - uy * sx) / den,
                        u = (ux * ry - uy * rx) / den
                    in
                        if t >= 0 and t < 1 and u >= 0 and u <= 1 then
                            acc & {[
                                Timestamp = ts{j} + (ts{j + 1} - ts{j}) * t,
                                Speed = if vs{j} = null or vs{j + 1} = null then null else vs{j} + (vs{j + 1} - vs{j}) * t,
                                Direction = if sx * (qy - ay) - sy * (qx - ax) > 0 then 1 else 2]}
                        else acc)
        in
            hits,

    DirName = (g as record, d as number) as text =>
        let v = if d = 1 then g[dirA]? else g[dirB]?
        in if v = null or v = "" then "Dir " & Text.From(d) else v,

    DirRole = (g as record, d as number) as text =>
        let v = if d = 1 then g[roleA]? else g[roleB]?
        in if v = null or v = "" then "Unclassified" else v,

    WithCrossings = Table.AddColumn(Grouped, "Crossings", (r) =>
        List.Combine(List.Transform(Gates, (g) =>
            let h = CrossTrack(r[Pts], g)
            in List.Transform(List.Positions(h), (i) =>
                h{i} & [Gate = g[name], DirectionName = DirName(g, h{i}[Direction]), Role = DirRole(g, h{i}[Direction]), IsFirstAtGate = (i = 0)])))),
    Slim = Table.SelectColumns(WithCrossings, {"TrackID", "Mode", "Crossings"}),
    Expanded = Table.ExpandListColumn(Slim, "Crossings"),
    NonNull = Table.SelectRows(Expanded, each [Crossings] <> null),
    Recs = Table.ExpandRecordColumn(NonNull, "Crossings",
        {"Gate", "Direction", "DirectionName", "Role", "Timestamp", "Speed", "IsFirstAtGate"}),
    Typed = Table.TransformColumnTypes(Recs, {
        {"Gate", type text}, {"Direction", Int64.Type}, {"DirectionName", type text}, {"Role", type text},
        {"Timestamp", type datetime}, {"Speed", type number}, {"IsFirstAtGate", type logical}}),
    WithInterval = Table.AddColumn(Typed, "Interval15", each
        let d = [Timestamp]
        in DateTime.From(Date.From(d)) + #duration(0, Time.Hour(d), Number.RoundDown(Time.Minute(d) / 15) * 15, 0),
        type datetime)
in
    WithInterval
