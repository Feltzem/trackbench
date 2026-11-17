// TrackBench — DataFromSky trajectory CSV → one row per tracked point.
//
// In Power BI Desktop, open Transform data to launch Power Query Editor.
// Create two Power Query parameters there (Home › Manage Parameters › New Parameter):
//   DfsCsvPath  Text      Full path to the DFS "Export Trajectories to CSV" file
//   VideoStart  Date/Time Start of the video. Used only when the file name has no
//                         YYYYMMDD_HHMMSS stamp (DFS names normally start with one).
// Then in Power Query Editor: Home › New Source › Blank Query › Advanced Editor ›
// paste this › name it "Track Points". Modeling › New parameter is not a substitute.
//
// Output columns
//   TrackID, Mode, Score, PointIndex, VideoSec, Timestamp, ClockSec, SurveyDate, X, Y, Speed
// X and Y are image pixels. Speed is in the export's unit (kpx/h when the survey has no
// real-world calibration). ClockSec is seconds since midnight — use it as the visual's Time.
let
    Path = DfsCsvPath,
    FileName = List.Last(Text.Split(Text.Replace(Path, "/", "\"), "\")),
    StampText = Text.Start(FileName, 15),
    StampDate = try #datetime(
            Number.From(Text.Middle(StampText, 0, 4)), Number.From(Text.Middle(StampText, 4, 2)), Number.From(Text.Middle(StampText, 6, 2)),
            Number.From(Text.Middle(StampText, 9, 2)), Number.From(Text.Middle(StampText, 11, 2)), Number.From(Text.Middle(StampText, 13, 2)))
        otherwise null,
    // A name with a date but no time, such as 20261029.csv, takes its time of day from VideoStart.
    DateOnly = try #date(Number.From(Text.Middle(FileName, 0, 4)), Number.From(Text.Middle(FileName, 4, 2)), Number.From(Text.Middle(FileName, 6, 2)))
        otherwise null,
    Start = if StampDate <> null and Text.Middle(StampText, 8, 1) = "_" then StampDate
        else if DateOnly <> null then DateTime.From(DateOnly) + (VideoStart - DateTime.From(Date.From(VideoStart)))
        else VideoStart,

    Raw = Lines.FromBinary(File.Contents(Path), QuoteStyle.None, false, 65001),
    NonEmpty = List.Select(Raw, each Text.Trim(_) <> ""),
    HeaderFields = List.Transform(Text.Split(NonEmpty{0}, ";"), Text.Trim),
    // Per-object columns come before "Trajectory(", per-frame groups after it.
    Fixed = List.PositionOf(List.Transform(HeaderFields, each Text.Contains(_, "Trajectory")), true),
    // Exports made without traffic regions list five per-frame fields and have no quoted field.
    HeadFields = List.Count(List.Select(List.Skip(HeaderFields, Fixed), each _ <> "" and _ <> ")")),
    ScoreIdx = List.PositionOf(List.Transform(HeaderFields, each Text.StartsWith(Text.Lower(_), "score")), true),
    Num = (t as text) as nullable number => try Number.FromText(Text.Trim(t), "en-US") otherwise null,

    // Each row: fixed fields, then groups of x; y; speed; acc; time; [image x; image y;] ["regions"].
    RowToPoints = (line as text) as list =>
        let
            f0 = List.Transform(Text.Split(line, ";"), Text.Trim),
            f = if List.Last(f0) = "" then List.RemoveLastN(f0, 1) else f0,
            pts = List.Buffer(List.Skip(f, Fixed)),
            q = List.PositionOf(List.Transform(pts, each Text.StartsWith(_, """")), true),
            k = if q >= 0 then q + 1 else if HeadFields = 5 then 5 else 8,
            n = Number.IntegerDivide(List.Count(pts), k),
            img = k >= 8,
            id = f{0}, mode = f{1}, score = if ScoreIdx >= 0 then Num(f{ScoreIdx}) else 100,
            out = List.Transform({0 .. n - 1}, (i) =>
                let
                    b = i * k,
                    t = Num(pts{b + 4})
                in
                    {id, mode, score, i, t, if t = null then null else Start + #duration(0, 0, 0, t),
                     Num(pts{b + (if img then 5 else 0)}), Num(pts{b + (if img then 6 else 1)}), Num(pts{b + 2})})
        in
            if n >= 2 then out else {},

    AllPoints = List.Combine(List.Transform(List.Skip(NonEmpty, 1), RowToPoints)),
    Points = Table.FromRows(AllPoints, type table [
        TrackID = text, Mode = text, Score = number, PointIndex = Int64.Type, VideoSec = number,
        Timestamp = datetime, X = number, Y = number, Speed = number]),
    Valid = Table.SelectRows(Points, each [X] <> null and [Y] <> null and [Timestamp] <> null),
    WithClock = Table.AddColumn(Valid, "ClockSec",
        each Number.Round(Duration.TotalSeconds([Timestamp] - DateTime.From(Date.From([Timestamp]))), 3), type number),
    WithDate = Table.AddColumn(WithClock, "SurveyDate", each Date.From([Timestamp]), type date),
    Result = Table.ReorderColumns(WithDate,
        {"TrackID", "Mode", "Score", "PointIndex", "VideoSec", "Timestamp", "ClockSec", "SurveyDate", "X", "Y", "Speed"})
in
    Result
