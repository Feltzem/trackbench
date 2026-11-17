// TrackBench — track points exported from the desktop app, for the TrackBench visual.
//
// Use this for large or multi-day surveys. The desktop app parses the DFS export quickly,
// keeps the shown modes, thins the points to 5 a second and writes one CSV:
//   TrackBench › Export › Track points for Power BI (.csv)
//
// In Power Query Editor create a Text parameter TrackPointsCsvPath with the full path to that
// CSV. Then New Source › Blank Query › Advanced Editor › paste this › name it "Track Points".
//
// Fields for the visual: Track ID ← TrackID, Time ← Timestamp (the field, not its hierarchy),
// Image X ← X, Image Y ← Y, Mode ← Mode, Speed ← Speed, Score ← Score.
// With Timestamp as Time, a survey of several days shows Counts › By day and hour.
// SurveyDate, Hour and ClockSec are for slicers and ordinary visuals.
let
    Source = Csv.Document(File.Contents(TrackPointsCsvPath), [Delimiter = ",", Encoding = 65001, QuoteStyle = QuoteStyle.Csv]),
    Promoted = Table.PromoteHeaders(Source, [PromoteAllScalars = true]),
    Typed = Table.TransformColumnTypes(Promoted, {
        {"TrackID", type text}, {"Mode", type text}, {"Score", type number}, {"PointIndex", Int64.Type},
        {"Timestamp", type datetime}, {"SurveyDate", type date}, {"ClockSec", type number},
        {"X", type number}, {"Y", type number}, {"Speed", type number}}, "en-US"),
    WithHour = Table.AddColumn(Typed, "Hour", each Time.Hour([Timestamp]), Int64.Type)
in
    WithHour
