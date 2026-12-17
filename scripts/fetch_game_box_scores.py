"""Publish box scores for the completed games listed on the Games tab."""
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
import json
import re
from pathlib import Path
from urllib.parse import urlencode

from fetch_players import SUMMARY, extract, fetch, verify_summary_event

SCHEDULE = Path("data/games.json")
OUTPUT = Path("data/game_box_scores.json")


def touchdown_scorers(summary):
    plays = summary.get("scoringPlays")
    if not isinstance(plays, list):
        return None
    totals = {}
    seen = set()
    for play in plays:
        if not isinstance(play, dict):
            return None
        if (play.get("scoringType") or {}).get("name") != "touchdown":
            continue
        play_id = play.get("id")
        if play_id and play_id in seen:
            continue
        if play_id:
            seen.add(play_id)
        team = (play.get("team") or {}).get("abbreviation", "")
        description = (play.get("text") or "").split(" (", 1)[0].strip()
        match = re.match(r"^(.+?)\s+(?:-?\d+\s+Y(?:d|ards?)\b|Fumble Recovery\b)", description, re.I)
        player = match.group(1) if match else None
        key = (team, player, "" if player else description)
        if key not in totals:
            totals[key] = {"player": player, "team": team, "touchdowns": 0}
            if not player:
                totals[key]["play"] = description
        totals[key]["touchdowns"] += 1
    return list(totals.values())


def collect_game(game, fetch_summary):
    game_id = str(game["id"])
    summary = fetch_summary(SUMMARY + "?" + urlencode({"event": game_id}))
    verify_summary_event(game_id, summary)
    event = {
        "id": game_id,
        "date": game.get("start"),
        "name": f"{game['away']['name']} at {game['home']['name']}",
    }
    teams = []
    for team_row in (summary.get("boxscore") or {}).get("teams") or []:
        stats = {
            stat["name"]: {
                "label": stat.get("label") or stat.get("displayName") or stat["name"],
                "value": str(stat["displayValue"]),
            }
            for stat in team_row.get("statistics") or []
            if stat.get("name") and stat.get("displayValue") is not None
        }
        if stats:
            teams.append({
                "name": (team_row.get("team") or {}).get("displayName", ""),
                "stats": stats,
            })
    return {"players": extract(event, summary), "teams": teams,
            "touchdown_scorers": touchdown_scorers(summary)}


def collect(schedule, fetch_summary=fetch):
    listed = schedule.get("games") if isinstance(schedule, dict) else None
    completed = {
        str(game["id"]): game
        for game in listed if isinstance(game, dict)
        and game.get("state") == "post" and str(game.get("id") or "").isdigit()
    } if isinstance(listed, list) else {}

    def read(game_id):
        try:
            return game_id, collect_game(completed[game_id], fetch_summary)
        except (OSError, ValueError, KeyError, TypeError, AttributeError):
            return game_id, None

    with ThreadPoolExecutor(max_workers=4) as pool:
        results = dict(pool.map(read, completed))
    games = {key: value for key, value in results.items() if value and (value["players"] or value["teams"]
             or value["touchdown_scorers"] is not None)}
    return {"games": games, "games_checked": len(completed),
            "games_unavailable": len(completed) - len(games)}


def main():
    try:
        schedule = json.loads(SCHEDULE.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        schedule = {}
    output = collect(schedule)
    output["checked_at"] = datetime.now(timezone.utc).isoformat()
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT.write_text(json.dumps(output, separators=(",", ":")), encoding="utf-8")
    print(f"Finished-game box scores: {len(output['games'])} of {output['games_checked']}")


if __name__ == "__main__":
    main()
