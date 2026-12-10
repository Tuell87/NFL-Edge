"""Paired weekly yardage replay using a local nflverse player-week release."""
import argparse
import csv
from collections import defaultdict
import hashlib
import json
import math
from pathlib import Path

from evaluate_holdout import calibration_bins
from evaluate_probabilities import THRESHOLDS, MIN_PRIOR, estimate

POSITIONS = {"QB", "RB", "WR", "TE", "FB"}


def metrics(pairs):
    n = len(pairs)
    return {"observations": n,
            "brier": sum((p-y)**2 for p, y in pairs)/n,
            "log_loss": -sum(math.log(p if y else 1-p) for p, y in pairs)/n,
            "accuracy_at_half": sum((p >= 0.5) == y for p, y in pairs)/n,
            "calibration_bins": calibration_bins({("all", None): pairs})}


def replay(rows, season):
    observations = defaultdict(set)
    for row in rows:
        if (row["season"] != str(season) or row["season_type"] != "REG" or
                not row["player_id"] or not row["game_id"] or row["position"] not in POSITIONS):
            continue
        for market in ("rushing_yards", "receiving_yards"):
            try:
                yards = int(row[market])
                week = int(row["week"])
            except (TypeError, ValueError):
                continue
            if 1 <= week <= 18:
                observations[week, row["player_id"], market].add((row["game_id"], yards))
    prior = defaultdict(list)
    scores = defaultdict(list)
    for (week, pid, market), values in sorted(observations.items()):
        if len(values) != 1:
            continue
        _, actual = next(iter(values))
        past = prior[pid, market]
        if week >= 13 and len(past) >= MIN_PRIOR:
            for line in THRESHOLDS:
                y = int(actual > line)
                scores[market, line, "existing"].append((estimate(past, line), y))
                scores[market, line, "v2"].append((estimate(past[-8:], line), y))
        past.append(actual)
    return scores


def evaluate(rows, season, calibration_rows=None):
    scores = replay(rows, season)
    if calibration_rows is not None:
        # Fit only on prior-season walk-forward predictions. No held-out labels
        # enter the bin rates. Small bins shrink toward the individual estimate.
        reference = replay(calibration_rows, season - 1)
        if not reference:
            raise ValueError("Prior-season calibration sample is empty")
        for key, pairs in list(scores.items()):
            bins = defaultdict(list)
            for p, y in reference.get(key, []):
                bins[min(int(p * 5), 4)].append(y)
            counts = {bucket: (sum(labels), len(labels)) for bucket, labels in bins.items()}
            calibrated = []
            for p, y in pairs:
                hits, n = counts.get(min(int(p * 5), 4), (0, 0))
                calibrated.append(((hits + 20 * p) / (n + 20), y))
            market, line, model = key
            scores[market, line, model + "_calibrated"] = calibrated
    return {"season": season, "calibration_season": season - 1 if calibration_rows is not None else None, "holdout_weeks": [13, 18], "status": "ok" if scores else "insufficient_data",
            "metrics": [{"market": market, "line": line, "engine": engine, **metrics(pairs)}
                        for (market, line, engine), pairs in sorted(scores.items())]}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("csv", type=Path)
    parser.add_argument("season", type=int)
    parser.add_argument("--previous-season-csv", type=Path, help="Fit optional calibration on season minus one")
    args = parser.parse_args()
    previous = None
    if args.previous_season_csv:
        with args.previous_season_csv.open(newline="") as handle:
            previous = list(csv.DictReader(handle))
    with args.csv.open(newline="") as handle:
        result = evaluate(csv.DictReader(handle), args.season, previous)
    if args.previous_season_csv:
        result["calibration_input_sha256"] = hashlib.sha256(args.previous_season_csv.read_bytes()).hexdigest()
    result["input_sha256"] = hashlib.sha256(args.csv.read_bytes()).hexdigest()
    print(json.dumps(result, allow_nan=False, indent=2))


if __name__ == "__main__":
    main()
