"""Create an immutable pregame shadow report from local NFL Edge feed snapshots."""
import argparse
from collections import defaultdict
from datetime import datetime, timedelta, timezone
import json
from pathlib import Path
from tempfile import NamedTemporaryFile

from build_td_context import recent_games, player_context
from evaluate_probabilities import estimate, parse_yards, THRESHOLDS, MIN_PRIOR
from fetch_odds import timestamp
from lab_markets import compare, name_key, published_snapshot, quotes
from observations import unique_rows

MARKETS = {"receiving": "player_reception_yds", "rushing": "player_rush_yds"}


def usable(feed, now, field="checked_at"):
    checked = timestamp(feed.get(field))
    return feed.get("status") == "ok" and checked and now - timedelta(days=1) <= checked <= now


def yard_samples(rows, now):
    samples = defaultdict(list)
    for row in unique_rows(rows):
        played = timestamp(row.get("game_date"))
        stat = parse_yards(row)
        if stat and played and played < now:
            category, yards = stat
            samples[str(row["player_id"]), MARKETS[category]].append((played, yards))
    return {key: [yards for _, yards in sorted(games)] for key, games in samples.items()}


def build(history, schedule, roster, odds, now, td_context=None):
    feeds = {"history": history, "games": schedule, "rosters": roster, "odds": odds}
    report = {"as_of": now.isoformat(), "engine": "algorithm-lab-v2.1", "research_only": True,
              "sources": {}, "forecasts": []}
    if td_context:
        feeds["td_context"] = dict(td_context, status="ok" if td_context.get("games") else "unavailable")
    for name, feed in feeds.items():
        report["sources"][name] = {"status": feed.get("status", "unavailable"),
                                   "checked_at": feed.get("checked_at"), "usable": bool(usable(feed, now))}
    report["sources"]["odds"]["provider"] = odds.get("source")
    report["sources"]["odds"]["coverage"] = {k: odds[k] for k in (
        "events_checked", "events_failed", "coverage_note") if k in odds}
    if not all(usable(feed, now) for feed in (history, schedule, roster)):
        return report
    scheduled_ids = {str(game["id"]) for game in schedule["games"] if game.get("state") == "pre"}
    rows = [row for row in history["rows"] if str(row.get("event_id")) not in scheduled_ids]
    samples = yard_samples(rows, now)
    recent, defense = recent_games({"rows": rows}, now)
    offers = quotes(odds.get("boards", []), now) if usable(odds, now) else {}
    lines = defaultdict(set)
    for (*identity, line) in offers:
        lines[tuple(identity)].add(line)
    teams_for_id = defaultdict(set)
    rosters = {}
    for team in roster["teams"]:
        if team.get("status") == "listed":
            rosters[team["team"]] = team["athletes"]
            for athlete in team["athletes"]:
                teams_for_id[athlete["player_id"]].add(team["team"])
    for game in schedule["games"]:
        start = timestamp(game.get("start"))
        away, home = game["away"]["name"], game["home"]["name"]
        if game.get("state") != "pre" or not start or start <= now or away not in rosters or home not in rosters:
            continue
        names = defaultdict(set)
        for athlete in rosters[away] + rosters[home]:
            names[name_key(athlete["player"])].add(athlete["player_id"])
        for team, opponent in ((away, home), (home, away)):
            for athlete in rosters[team]:
                pid, player = athlete["player_id"], athlete["player"]
                if len(teams_for_id[pid]) != 1:
                    continue
                context_game = (td_context or {}).get("games", {}).get(str(game["id"]), {})
                injury = None
                if (report["sources"].get("td_context", {}).get("usable") and
                        timestamp(context_game.get("start")) == start and len(names[name_key(player)]) == 1):
                    injury = context_game.get("players", {}).get(name_key(player), {}).get("injury")
                if injury in {"OUT", "IR"}:
                    continue
                for market in (*MARKETS.values(), "player_anytime_td"):
                    identity = (away, home, start, name_key(player), market)
                    matched = len(names[name_key(player)]) == 1
                    thresholds = lines.get(identity, set()) if matched else set()
                    if market == "player_anytime_td":
                        context = player_context(recent.get(pid, {}), team, opponent, defense)
                        if context.get("games", 0) < MIN_PRIOR:
                            continue
                        n = context["games"]
                        predictions = [(None, (context["scored"] + 1) / (n + 2), None)]
                    else:
                        values = samples.get((pid, market), [])
                        n = len(values)
                        if n < MIN_PRIOR:
                            continue
                        predictions = [(line, estimate(values[-8:], line), estimate(values, line))
                                       for line in sorted(set(THRESHOLDS) | thresholds)]
                    for line, probability, baseline in predictions:
                        books = offers.get((*identity, line), {}) if matched else {}
                        report["forecasts"].append({
                            "event_id": game["id"], "kickoff": start.isoformat(), "player_id": pid,
                            "player": player, "team": team, "market": market, "line": line,
                            "sample_games": min(n, 8), "probability": probability,
                            "injury_report": injury, "availability": "unverified",
                            "basis": "recent_rushing_receiving_tds" if line is None else "historical_over",
                            "legacy_yardage_probability": baseline,
                            **compare(books, market, probability)})
    report["forecasts"].sort(key=lambda row: -row["probability"])
    return report


def read_feed(directory, name):
    path = directory / (name + ".json")
    if not path.exists():
        return {}
    return json.loads(path.read_text())


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path, help="Directory with NFL Edge feed JSON")
    parser.add_argument("output", type=Path, help="New shadow report filename")
    args = parser.parse_args()
    feeds = [read_feed(args.directory, name) for name in ("history", "games", "rosters", "lab_odds")]
    if not feeds[-1]:
        feeds[-1] = published_snapshot(read_feed(args.directory, "odds"))
    context = read_feed(args.directory, "td_context")
    report = build(*feeds, datetime.now(timezone.utc), td_context=context)
    # Exclusive publication prevents re-running over previously issued forecasts.
    with NamedTemporaryFile(dir=args.output.parent, mode="w", delete=False) as handle:
        temp = Path(handle.name)
        try:
            json.dump(report, handle, allow_nan=False, separators=(",", ":"))
            handle.flush()
            args.output.hardlink_to(temp)
        finally:
            temp.unlink(missing_ok=True)
    print(f"Archived {len(report['forecasts'])} shadow forecasts.")


if __name__ == "__main__":
    main()
