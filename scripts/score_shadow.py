"""Score one frozen pregame forecast per identity against later ESPN yardage rows."""
import argparse
from collections import defaultdict
import json
from pathlib import Path

from algorithm_lab import MARKETS
from evaluate_lab import metrics
from evaluate_probabilities import parse_yards
from fetch_odds import timestamp
from observations import unique_rows


def score(report, history):
    as_of = timestamp(report.get("as_of"))
    settled = timestamp(history.get("checked_at"))
    if not as_of or not settled or settled <= as_of or history.get("status") != "ok":
        raise ValueError("A dated pregame report and later completed-game history are required")
    actuals = {}
    for row in unique_rows(history["rows"]):
        parsed = parse_yards(row)
        start = timestamp(row.get("game_date"))
        if parsed and start and as_of < start < settled:
            category, yards = parsed
            actuals[str(row["event_id"]), str(row["player_id"]), MARKETS[category], start] = yards
    scores = defaultdict(list)
    seen = set()
    skipped = 0
    for row in report["forecasts"]:
        start = timestamp(row["kickoff"])
        key = (str(row["event_id"]), str(row["player_id"]), row["market"], start)
        line = row["line"]
        if line is None:
            continue
        identity = (*key, line)
        if identity in seen:
            raise ValueError("Duplicate forecast identity in snapshot")
        seen.add(identity)
        if key not in actuals:
            skipped += 1
            continue
        y = int(actuals[key] > line)
        for model, field in (("v2", "probability"), ("existing", "legacy_yardage_probability")):
            scores[row["market"], line, model].append((row[field], y))
    return {"issued_at": report["as_of"], "settlement_snapshot": history["checked_at"],
            "yardage_scored": len(seen) - skipped, "yardage_unsettled": skipped,
            "metrics": [{"market": k[0], "line": k[1], "engine": k[2], **metrics(pairs)}
                        for k, pairs in sorted(scores.items())]}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("snapshot", type=Path)
    parser.add_argument("history", type=Path)
    args = parser.parse_args()
    print(json.dumps(score(json.loads(args.snapshot.read_text()), json.loads(args.history.read_text())), indent=2))


if __name__ == "__main__":
    main()
