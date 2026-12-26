#!/usr/bin/env python3
"""Join player history to upcoming scoreboard matchups without guessing injuries."""
from collections import defaultdict
import json
import importlib.util
spec = importlib.util.spec_from_file_location("readiness_gate", "scripts/readiness_gate.py")
readiness_gate = importlib.util.module_from_spec(spec)
spec.loader.exec_module(readiness_gate)
context_spec = importlib.util.spec_from_file_location("opponent_context", "scripts/opponent_context.py")
opponent_context = importlib.util.module_from_spec(context_spec)
context_spec.loader.exec_module(opponent_context)
from datetime import datetime, timezone, timedelta
from pathlib import Path

OUTPUT = Path("data/matchups.json")
def build(games, players, now, rosters=None, history=None):
    index = opponent_context.prepare(history or {}, now)
    id_counts = defaultdict(int)
    for game in games:
        id_counts[str(game.get("id") or "")] += 1
    roster_index = {}
    teams_by_player = defaultdict(set)
    try:
        checked = datetime.fromisoformat(str((rosters or {}).get("checked_at") or "").replace("Z", "+00:00"))
        fresh = checked.tzinfo is not None and timedelta(0) <= now - checked <= timedelta(hours=24)
    except (ValueError, TypeError):
        fresh = False
    for team in ((rosters or {}).get("teams", []) if fresh else []):
        if team.get("status") != "listed":
            continue
        name = team.get("team")
        roster_index[name] = {str(a.get("player_id")) for a in team.get("athletes", [])
                              if a.get("player_id")}
        for player_id in roster_index[name]:
            teams_by_player[player_id].add(name)
    upcoming = []
    for game in games:
        try:
            start = datetime.fromisoformat(str(game.get("start", "")).replace("Z", "+00:00"))
        except (TypeError, ValueError):
            continue
        if start.tzinfo is None or start <= now or game.get("state") != "pre":
            continue
        home, away = game.get("home") or {}, game.get("away") or {}
        if (not home.get("name") or not away.get("name") or home["name"] == away["name"]
                or id_counts[str(game.get("id") or "")] != 1):
            continue
        upcoming.append({"id": game.get("id"), "start": game.get("start"),
                         "home": home["name"], "away": away["name"]})
    matches = []
    for player in players:
        team = str(player.get("team") or "").strip()
        player_id = str(player.get("player_id") or "").strip()
        player_name = str(player.get("player") or "").strip()
        if not team or not player_id or not player_name:
            continue
        team_source = "historical_box_score"
        listed_teams = teams_by_player.get(player_id, set())
        if len(listed_teams) > 1:
            continue
        if len(listed_teams) == 1:
            listed_team = next(iter(listed_teams))
            if listed_team == team or team in roster_index:
                team = listed_team
                team_source = "espn_roster_snapshot"
        for game in upcoming:
            if team not in (game["home"], game["away"]):
                continue
            opponent = game["away"] if team == game["home"] else game["home"]
            matches.append({"player": player_name, "player_id": player_id, "team": team, "team_source": team_source,
                            "market": player.get("market"),
                            "games_sampled": player.get("games"),
                            "sample_quality": player.get("sample_quality", "unavailable"),
                            "sample_quality_reasons": player.get("sample_quality_reasons", []),
                            "opponent": opponent,
                            "opponent_context": opponent_context.context(index, history or {}, opponent, game["id"], game["start"]),
                            "game_start": game["start"], "event_id": str(game["id"] or ""),
                            "roster_listing": ("listed" if player_id in roster_index[team]
                                               else "not_found_in_snapshot") if team in roster_index
                                              else "unavailable",
                            "roster_listing_source": "ESPN team roster snapshot",
                            "availability": "unverified",
                            "injury_status": "unverified",
                            "matchup_adjustment": None,
                            "prediction_ready": False})
    return readiness_gate.annotate(matches)

def pack_contexts(matches):
    """Keep one compact context per exact game and opponent, not one per player."""
    contexts = {}
    for row in matches:
        ctx = row.pop("opponent_context", None)
        if not ctx:
            continue
        key = (row["event_id"], row["game_start"], row["opponent"])
        entry = {**ctx, "event_id": row["event_id"], "game_start": row["game_start"]}
        if key not in contexts:
            contexts[key] = entry
        elif contexts[key] != entry:
            contexts[key] = None
    return [entry for entry in contexts.values() if entry is not None]

def main():
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    try:
        games = json.loads(Path("data/games.json").read_text())
        baseline = json.loads(Path("data/baseline.json").read_text())
        try:
            rosters = json.loads(Path("data/rosters.json").read_text())
        except (OSError, ValueError, TypeError):
            rosters = {}
        try:
            history = json.loads(Path("data/history.json").read_text())
        except (OSError, ValueError, TypeError):
            history = {}
        matches = build(games.get("games", []) if games.get("status") == "ok" else [],
                        baseline.get("players", []) if baseline.get("status") == "ok" else [],
                        datetime.now(timezone.utc), rosters, history)
        result = {"status": "ok" if matches else "no_upcoming_player_matchups",
                  "checked_at": datetime.now(timezone.utc).isoformat(), "matchups": matches,
                  "opponent_contexts": pack_contexts(matches)}
    except (OSError, ValueError, TypeError):
        result = {"status": "unavailable", "matchups": []}
    result["limitations"] = "Opponent pairing and ESPN roster listing cross-check only; roster listing is not active-game status. Injury and active-roster status unverified. Optional descriptive opponent context uses three to eight earlier reconciled reported games; not official team totals or an opponent-strength adjustment. Rushing context unavailable. No player prediction."
    OUTPUT.write_text(json.dumps(result, indent=2))
    print("Upcoming player matchups:", len(result["matchups"]))
if __name__ == "__main__":
    main()
