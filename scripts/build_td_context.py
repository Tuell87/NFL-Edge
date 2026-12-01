"""Build compact pregame TD research context from ESPN box scores and game summaries."""
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
import json
from pathlib import Path
import re
from statistics import mean
from urllib.parse import urlencode

from fetch_players import SUMMARY, fetch
from observations import unique_rows

CHANNELS = {"rushing": "CAR", "receiving": "TGTS"}
GAME_WINDOW = timedelta(weeks=8)


def timestamp(value):
    try:
        result = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
        return result if result.tzinfo else None
    except ValueError:
        return None


def name_key(value):
    return " ".join(value.split()).lower()


def recent_games(history, now):
    players = defaultdict(dict)
    scoring = defaultdict(dict)
    for row in unique_rows(history.get("rows", [])):
        category = row["category"]
        date = timestamp(row.get("game_date"))
        if category not in CHANNELS or date is None or not now - GAME_WINDOW <= date < now:
            continue
        away, sep, home = row.get("game", "").partition(" at ")
        team = row.get("team")
        if not sep or team not in (away, home) or home == away:
            continue
        try:
            touchdowns = int(row["stats"]["TD"])
            opportunities = int(row["stats"][CHANNELS[category]])
        except (KeyError, TypeError, ValueError):
            continue
        if touchdowns < 0 or opportunities < 0:
            continue

        event = row["event_id"]
        opponent = home if team == away else away
        player = players[row["player_id"]].setdefault(event, {"date": date, "team": team, "channels": {}})
        if player["team"] == team and player["date"] == date:
            player["channels"][category] = (touchdowns, opportunities)
        game_totals = scoring[category]
        game_totals[event, opponent] = game_totals.get((event, opponent), 0) + touchdowns
    return players, scoring


def player_context(games, team, opponent, scoring):
    recent = sorted((game for game in games.values() if game["team"] == team),
                    key=lambda game: game["date"], reverse=True)[:6]
    if len(recent) < 3:
        return {}
    opportunities = [sum(chances for _, chances in game["channels"].values()) for game in recent]
    scored = sum(any(tds for tds, _ in game["channels"].values()) for game in recent)
    context = {"games": len(recent), "scored": scored, "opportunities": round(mean(opportunities), 1)}
    if len(recent) >= 4:
        context["recent_opportunities"] = round(mean(opportunities[:2]), 1)

    allowed = []
    for category, samples in scoring.items():
        defense = [tds for (_, team_name), tds in samples.items() if team_name == opponent]
        volume = sum(game["channels"].get(category, (0, 0))[1] for game in recent)
        league_average = mean(samples.values())
        if volume and len(defense) >= 4 and league_average > 0:
            # Shrink noisy opponent samples toward league average.
            allowed.append((volume, (sum(defense) / league_average + 6) / (len(defense) + 6)))
    if allowed:
        context["opponent_multiplier"] = round(sum(v * ratio for v, ratio in allowed) / sum(v for v, _ in allowed), 3)
    return context


def summary_context(summary, game, now):
    injuries = {}
    start = timestamp(game["start"])
    for group in summary.get("injuries") or []:
        team = (group.get("team") or {}).get("displayName")
        if team not in (game["home"]["name"], game["away"]["name"]):
            continue
        for entry in group.get("injuries") or []:
            athlete = str((entry.get("athlete") or {}).get("id") or "")
            date = timestamp(entry.get("date"))
            if not athlete or date is None or not now - timedelta(days=14) <= date <= now:
                continue
            details = entry.get("details") or {}
            status = (details.get("fantasyStatus") or {}).get("description", "").upper()
            return_date = details.get("returnDate") or ""
            # The generic status may refer to the previous game. Exclude only if
            # ESPN also projects a return after this kickoff's calendar date.
            future_return = bool(re.fullmatch(r"\d{4}-\d{2}-\d{2}", return_date)
                                 and return_date > start.date().isoformat())
            if status in {"OUT", "IR"} and not future_return:
                status = "REPORTED INJURED"
            if status not in {"OUT", "IR", "DOUBTFUL", "QUESTIONABLE", "REPORTED INJURED"}:
                continue
            key = (team, athlete)
            if key not in injuries or date >= injuries[key][0]:
                injuries[key] = (date, status)
    weather = (summary.get("gameInfo") or {}).get("weather") or {}
    temperature = weather.get("temperature")
    return {key: status for key, (_, status) in injuries.items()}, temperature if type(temperature) is int else None


def build(schedule, roster, history, now, get_summary=fetch):
    if schedule.get("status") != "ok":
        return {}
    players, scoring = recent_games(history, now)
    roster_time = timestamp(roster.get("checked_at"))
    teams = {team["team"]: team["athletes"] for team in roster.get("teams", [])
             if team["status"] == "listed" and roster_time and now - timedelta(days=1) <= roster_time <= now}

    def collect(game):
        away, home = game["away"]["name"], game["home"]["name"]
        try:
            summary = get_summary(SUMMARY + "?" + urlencode({"event": game["id"]}))
            injuries, temperature = summary_context(summary, game, now)
        except (OSError, ValueError, TypeError, AttributeError):
            injuries, temperature = {}, None
        matches = defaultdict(list)
        if away in teams and home in teams:
            for team, opponent in ((away, home), (home, away)):
                for athlete in teams[team]:
                    player_id = athlete["player_id"]
                    context = player_context(players.get(player_id, {}), team, opponent, scoring)
                    injury = injuries.get((team, player_id))
                    if injury:
                        context["injury"] = injury
                    name = name_key(athlete["player"])
                    matches[name].append(context)
                    alias = re.sub(r" (?:jr|sr|ii|iii|iv)\.?$", "", name)
                    if alias != name:
                        matches[alias].append(context)
        return game["id"], {"start": game["start"], "temperature": temperature,
                            "players": {name: rows[0] for name, rows in matches.items()
                                        if len(rows) == 1 and rows[0]}}

    upcoming = [game for game in schedule.get("games", []) if game["state"] == "pre"
                and str(game["id"]).isdigit() and (timestamp(game["start"]) or now) > now]
    with ThreadPoolExecutor(max_workers=4) as pool:
        return dict(pool.map(collect, upcoming))


def main():
    data = Path("data")
    inputs = []
    for name in ("games", "rosters", "history"):
        try:
            inputs.append(json.loads((data / f"{name}.json").read_text()))
        except (OSError, ValueError):
            inputs.append({})
    now = datetime.now(timezone.utc)
    games = build(*inputs, now)
    data.mkdir(exist_ok=True)
    (data / "td_context.json").write_text(json.dumps({"checked_at": now.isoformat(), "games": games},
                                                   separators=(",", ":")))
    print(f"Anytime TD context: {len(games)} upcoming games")


if __name__ == "__main__":
    main()
