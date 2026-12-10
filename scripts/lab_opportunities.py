"""Summarize historical NFL participation and play tendencies through a completed week."""
import argparse
import csv
import gzip
import hashlib
import json
from collections import Counter, defaultdict
from pathlib import Path


def season_week(row, season, through_week):
    return (row.get("season") == str(season) and str(row.get("week", "")).isdigit()
            and 1 <= int(row["week"]) <= through_week)


def unambiguous(rows):
    unique = {}
    for key, value in rows:
        if key not in unique:
            unique[key] = value
        elif unique[key] != value:
            unique[key] = None
    return [(key, value) for key, value in unique.items() if value is not None]


def play_rows(source, season, through_week):
    for row in source:
        if not season_week(row, season, through_week) or row["season_type"] != "REG":
            continue
        kind = row["play_type"]
        if kind not in {"pass", "run"} or row["qb_kneel"] == "1" or row["qb_spike"] == "1":
            continue
        offense, defense = row["posteam"], row["defteam"]
        if {offense, defense} != {row["home_team"], row["away_team"]} or not offense or not defense:
            continue
        if not row["game_id"] or not row["play_id"]:
            continue
        coach = row["home_coach"] if offense == row["home_team"] else row["away_coach"]
        athlete = row["receiver_player_id"] if kind == "pass" else row["rusher_player_id"]
        yardline = row["yardline_100"]
        try:
            distance = float(yardline)
        except (TypeError, ValueError):
            distance = None
        red_zone = distance <= 20 if distance is not None and 0 < distance <= 100 else None
        yield (row["game_id"], row["play_id"]), (offense, defense, coach, kind, athlete, red_zone)


def snap_rows(source, season, through_week):
    for row in source:
        if not season_week(row, season, through_week) or row.get("game_type") != "REG":
            continue
        snaps = row["offense_snaps"]
        if row["game_id"] and row["pfr_player_id"] and row["team"] and snaps.isdigit():
            yield (row["game_id"], row["team"], row["pfr_player_id"]), int(snaps)


def summarize(plays, snaps, season, through_week):
    tendencies = defaultdict(Counter)
    opportunities = defaultdict(Counter)
    defenses = defaultdict(Counter)
    kept = unambiguous(play_rows(plays, season, through_week))
    for (game, _), (offense, defense, coach, kind, athlete, red_zone) in kept:
        tendencies[game, offense, coach][kind] += 1
        if red_zone:
            defenses[game, defense][kind] += 1
            if athlete:
                opportunities[game, offense, athlete][kind] += 1
    snap_counts = unambiguous(snap_rows(snaps, season, through_week))
    return {"season": season, "through_week": through_week,
            "coverage": {"eligible_plays": len(kept), "snap_player_games": len(snap_counts)},
            "team_tendencies": [{"game_id": game, "team": team, "head_coach": coach or None,
                                 "pass_plays": c["pass"], "run_plays": c["run"]}
                                for (game, team, coach), c in sorted(tendencies.items())],
            "red_zone_opportunities": [{"game_id": game, "team": team, "gsis_player_id": pid,
                                        "rushes": c["run"], "targets": c["pass"]}
                                       for (game, team, pid), c in sorted(opportunities.items())],
            "red_zone_defense": [{"game_id": game, "team": team,
                                  "pass_plays_faced": c["pass"], "run_plays_faced": c["run"]}
                                 for (game, team), c in sorted(defenses.items())],
            "participation": [{"game_id": game, "team": team, "pfr_player_id": pid,
                               "offense_snaps": count} for (game, team, pid), count in sorted(snap_counts)]}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("play_by_play_gz", type=Path)
    parser.add_argument("snap_csv", type=Path)
    parser.add_argument("season", type=int)
    parser.add_argument("through_week", type=int, choices=range(1, 19))
    args = parser.parse_args()
    with gzip.open(args.play_by_play_gz, "rt", newline="") as pbp, args.snap_csv.open(newline="") as snaps:
        report = summarize(csv.DictReader(pbp), csv.DictReader(snaps), args.season, args.through_week)
    report["input_sha256"] = {p.name: hashlib.sha256(p.read_bytes()).hexdigest()
                              for p in (args.play_by_play_gz, args.snap_csv)}
    print(json.dumps(report, allow_nan=False))


if __name__ == "__main__":
    main()
