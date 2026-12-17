#!/usr/bin/env python3
"""Fetch a bounded NFL FanDuel sample for a static site. Never publish credentials."""
import json
import math
import os
from calendar import monthrange
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path
from statistics import median
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import Request, urlopen

BASE = "https://api.the-odds-api.com/v4/sports/americanfootball_nfl"
OUTPUT = Path("data/odds.json")
SCHEDULE = Path("data/games.json")
MARKETS = "player_anytime_td,player_reception_yds,player_rush_yds"
TD_MARKET = 'player_anytime_td'
GAME_MARKETS = ('h2h', 'spreads', 'totals')
TD_BOOKMAKERS = 'fanduel,draftkings,betmgm,caesars'
PROPLINE_URL = "https://api.prop-line.com/v1/sports/football_nfl/odds"
MAX_EVENTS = 8
FULL_MARKET_EVENTS = 2
MAX_LOOKAHEAD = timedelta(hours=12)
FREE_MONTHLY_CREDITS = 500
CREDIT_RESERVE = 25
PROVIDER_ERROR_CODES = {
    "INVALID_KEY", "DEACTIVATED_KEY", "OUT_OF_USAGE_CREDITS", "EXCEEDED_FREQ_LIMIT",
    "INVALID_MARKET", "INVALID_MARKET_COMBO", "INVALID_BOOKMAKERS", "EVENT_NOT_FOUND",
}


def report_odds_error(stage, error):
    if isinstance(error, HTTPError):
        try:
            code = json.loads(error.read(4096)).get("error_code")
        except (OSError, ValueError, AttributeError):
            code = None
        known_code = f" ({code})" if isinstance(code, str) and code in PROVIDER_ERROR_CODES else ""
        print(f"FanDuel {stage} request failed: provider HTTP {error.code}{known_code}.")
    elif isinstance(error, OSError):
        print(f"FanDuel {stage} request failed: network error.")
    else:
        print(f"FanDuel {stage} request failed: invalid response.")


def request(path, key, *, quota=None, **params):
    query = urlencode({"apiKey": key, **params})
    with urlopen(Request(f"{BASE}{path}?{query}", headers={"Accept": "application/json"}), timeout=25) as response:
        if quota is not None:
            for field in ('remaining', 'used'):
                value = response.headers.get(f'x-requests-{field}', '')
                if value.isascii() and value.isdecimal():
                    quota[field] = int(value)
        return json.load(response)


def td_market_consensus(board, now):
    """One fresh Yes price per book, using the Terminal's median implied chance."""
    books = defaultdict(lambda: defaultdict(set))
    for book in board.get("bookmakers") or []:
        if book.get("key") not in TD_BOOKMAKERS.split(","):
            continue
        for market in book.get("markets") or []:
            if market.get("key") != TD_MARKET or not fresh_quote(market.get("last_update"), now):
                continue
            for outcome in market.get("outcomes") or []:
                price = outcome.get("price")
                player = outcome.get("description")
                if (str(outcome.get("name")).strip().lower() != "yes"
                        or not isinstance(player, str) or not player.strip()
                        or outcome.get("point") is not None or type(price) is not int
                        or not 100 <= abs(price) <= 2**53 - 1):
                    continue
                chance = 100 / (price + 100) if price > 0 else -price / (100 - price)
                books[" ".join(player.split()).lower()][book["key"]].add(chance)
    consensus = {}
    for player, prices in books.items():
        usable = [next(iter(values)) for values in prices.values() if len(values) == 1]
        if len(usable) >= 2:
            consensus[player] = {"chance": median(usable), "books": len(usable)}
    return consensus


def normalize(events, boards, now=None):
    results = []
    for event, board in zip(events, boards):
        consensus = td_market_consensus(board, now) if now else {}
        for bookmaker in board.get("bookmakers") or []:
            if bookmaker.get("key") != "fanduel":
                continue
            for market in bookmaker.get("markets") or []:
                for outcome in market.get("outcomes") or []:
                    price = outcome.get("price")
                    if (type(price) not in (int, float) or not 100 <= abs(price) <= 2**53 - 1
                            or not math.isfinite(price) or price != int(price)):
                        continue
                    line = outcome.get("point")
                    if line is not None and (type(line) not in (int, float) or not -(2**53 - 1) <= line <= 2**53 - 1):
                        continue
                    player = outcome.get("description", "")
                    reference = (consensus.get(" ".join(player.split()).lower())
                                 if market.get("key") == TD_MARKET and isinstance(player, str) else None)
                    results.append({
                        "event": f"{event.get('away_team', '')} @ {event.get('home_team', '')}",
                        "commence_time": event.get("commence_time"),
                        "market": market.get("key"),
                        "player": player,
                        **({"td_consensus": reference} if reference else {}),
                        "side": outcome.get("name", ""),
                        "line": line,
                        "odds": int(price),
                        # The event-odds endpoint reports freshness per market.
                        "bookmaker_updated": market.get("last_update"),
                        "provider": "The Odds API", "bookmaker": "fanduel", "quote_timestamp_kind": "market_updated",
                        "provider_event_id": event.get("id"),
                    })
    return results


def game_market_rows(boards, now):
    """Publish upcoming main FanDuel game markets separately from player props."""
    if not isinstance(boards, list):
        raise ValueError("Invalid game-market board")
    rows = []
    for event in boards:
        start = timestamp(event.get("commence_time"))
        away, home = event.get("away_team"), event.get("home_team")
        if not start or not now < start <= now + timedelta(days=8) or not away or not home:
            continue
        for book in event.get("bookmakers") or []:
            if book.get("key") != "fanduel":
                continue
            for market in book.get("markets") or []:
                key = market.get("key")
                updated = market.get("last_update") or book.get("last_update")
                if key not in GAME_MARKETS or not fresh_quote(updated, now):
                    continue
                for outcome in market.get("outcomes") or []:
                    side, line, price = outcome.get("name"), outcome.get("point"), outcome.get("price")
                    allowed = ("Over", "Under") if key == "totals" else (away, home)
                    if side not in allowed or type(price) is not int or not 100 <= abs(price) <= 2**53 - 1:
                        continue
                    if key != "h2h" and (type(line) not in (int, float) or not math.isfinite(line)):
                        continue
                    rows.append({"event": f"{away} @ {home}", "commence_time": start.isoformat(),
                                 "market": key, "player": "", "side": side, "line": line if key != "h2h" else None,
                                 "odds": price, "bookmaker_updated": updated, "provider": "The Odds API",
                                 "bookmaker": "fanduel", "provider_event_id": event.get("id"),
                                 "quote_timestamp_kind": "market_updated" if market.get("last_update") else "bookmaker_updated"})
    return rows


def upcoming_events(events, now, *, lookahead=MAX_LOOKAHEAD, limit=MAX_EVENTS):
    eligible = {}
    for event in events:
        if not isinstance(event, dict):
            continue
        try:
            start = datetime.fromisoformat(str(event.get("commence_time", "")).replace("Z", "+00:00"))
        except (TypeError, ValueError):
            continue
        if start.tzinfo is not None and now < start <= now + lookahead and isinstance(event.get("id"), str) and event["id"]:
            previous = eligible.get(event["id"])
            if previous is None or start < previous[0]:
                eligible[event["id"]] = (start, event)
    return [event for _, event in sorted(eligible.values(), key=lambda entry: entry[0])[:limit]]


def credit_budget(remaining, used, now):
    """Pace spending across the UTC month and leave a reserve on the key."""
    days = monthrange(now.year, now.month)[1]
    monthly = FREE_MONTHLY_CREDITS - CREDIT_RESERVE
    allowance = monthly * now.day // days
    # Hold back credits for the rest of the month, including the reserve.
    return max(0, min(remaining - CREDIT_RESERVE, allowance - used))


def collect(key, now, trace=None):
    trace = {} if trace is None else trace
    quota = {}
    listing = request("/events", key, quota=quota)
    if not isinstance(listing, list):
        raise ValueError("Invalid odds event listing")
    events = upcoming_events(listing, now)
    trace["listing"] = upcoming_events(listing, now, lookahead=timedelta(days=8), limit=None)
    trace["eligible"] = {event["id"] for event in events}
    trace["attempts"] = {}
    trace["main"] = "credit_limited"
    markets = []
    failed = 0
    checked = 0
    budget = credit_budget(quota.get('remaining', 0), quota.get('used', FREE_MONTHLY_CREDITS), now)
    game_markets = []
    # A single league-wide call covers the main board at three market credits.
    # Leave room for one TD request if at least one game is near kickoff.
    if budget >= len(GAME_MARKETS) + bool(events):
        budget -= len(GAME_MARKETS)
        try:
            board = request("/odds", key, bookmakers="fanduel",
                            markets=",".join(GAME_MARKETS), oddsFormat="american")
            game_markets = game_market_rows(board, now)
            trace["main"] = "no_quotes"
        except (OSError, ValueError, TypeError, AttributeError) as error:
            trace["main"] = "failed"
            report_odds_error("main game markets", error)
    selected = events[:budget]
    extras = budget - len(selected)
    trace["selected"] = {event["id"] for event in selected}
    for index, event in enumerate(selected):
        markets_for_game = MARKETS if index < FULL_MARKET_EVENTS and extras >= 2 else TD_MARKET
        if markets_for_game == MARKETS:
            extras -= 2
        checked += 1
        attempts = trace["attempts"][event["id"]] = {m: "market_limited" for m in MARKETS.split(",")}
        attempts.update({m: "failed" for m in markets_for_game.split(",")})
        try:
            board = request(f"/events/{event['id']}/odds", key, regions="us",
                            bookmakers=TD_BOOKMAKERS, markets=markets_for_game, oddsFormat="american")
            if not isinstance(board, dict) or board.get("id") != event["id"]:
                raise ValueError("Odds board does not match the requested event")
            markets.extend(normalize([event], [board], now))
            attempts.update({m: "no_quotes" for m in markets_for_game.split(",")})
        except (OSError, ValueError, TypeError, AttributeError) as error:
            report_odds_error('game odds', error)
            failed += 1
            if isinstance(error, HTTPError) and error.code in (401, 403, 429):
                break
    if events and not selected:
        print("FanDuel game odds skipped: outside the available credit budget.")
    return {
        "status": "ok" if markets else "fetch_failed" if failed else "no_markets",
        **({"coverage_note": "credit_limit" if quota.get('remaining') == 0 else "credit_budget"}
           if len(selected) < len(events) else {}),
        "events_checked": checked,
        "events_failed": failed,
        "markets": markets,
        "game_markets": game_markets,
    }


def timestamp(value):
    try:
        time = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    except ValueError:
        return None
    return time if time.tzinfo is not None else None


def fresh_quote(value, now):
    time = timestamp(value)
    return time is not None and now - timedelta(hours=24) <= time <= now + timedelta(minutes=5)


def propline_td_rows(boards, primary, now, week=None):
    """Publish FanDuel candidates for games missing primary TD coverage."""
    if not isinstance(boards, list):
        raise ValueError("Invalid backup board")
    primary_games = [
        (row["event"].casefold(), timestamp(row["commence_time"])) for row in primary
        if row["market"] == TD_MARKET and str(row["side"]).strip().lower() == "yes"
        and row["player"] and fresh_quote(row["bookmaker_updated"], now)
    ]
    rows = []
    seen_games = set()
    # The backup's bulk call can cover the whole week without extra requests.
    candidates = (upcoming_events(boards, now, lookahead=timedelta(days=8), limit=None)
                  if week is not None else upcoming_events(boards, now))
    for board in candidates:
        home, away = board.get("home_team"), board.get("away_team")
        if not all(isinstance(team, str) and team.strip() for team in (home, away)):
            continue
        event = f"{away.strip()} @ {home.strip()}"
        start = timestamp(board["commence_time"])
        matchup = (event.casefold(), start)
        if week is not None and not any(name == matchup[0] and abs(time - start) <= timedelta(minutes=30)
                                        for name, time in week):
            continue
        if matchup in seen_games or any(
            name == matchup[0] and time is not None and abs(time - start) <= timedelta(minutes=30)
            for name, time in primary_games
        ):
            continue
        seen_games.add(matchup)
        players = {}
        for book in board.get("bookmakers") or []:
            if not isinstance(book, dict) or book.get("key") != "fanduel":
                continue
            for market in book.get("markets") or []:
                if (not isinstance(market, dict) or market.get("key") != TD_MARKET
                        or market.get("suspended_at") or market.get("period") not in (None, "game")
                        or market.get("line_type") not in (None, "main")):
                    continue
                for outcome in market.get("outcomes") or []:
                    if not isinstance(outcome, dict) or outcome.get("point") is not None:
                        continue
                    name = outcome.get("name")
                    player = outcome.get("description") or name
                    price = outcome.get("price")
                    updated = outcome.get("last_seen_at") or market.get("last_update")
                    if (not isinstance(name, str) or not isinstance(player, str) or not player.strip()
                            or (name.strip().casefold() != "yes" and name.strip().casefold() != player.strip().casefold())
                            or player.strip().casefold() in ("yes", "no", "over", "under")
                            or type(price) is not int or not 100 <= abs(price) <= 2**53 - 1
                            or not fresh_quote(updated, now)):
                        continue
                    player = " ".join(player.split())
                    row = {"event": event, "commence_time": start.isoformat(), "market": TD_MARKET,
                           "player": player, "side": "Yes", "line": None, "odds": price,
                           "bookmaker_updated": updated, "provider": "PropLine",
                           "bookmaker": "fanduel", "provider_event_id": board.get("id"),
                           "quote_timestamp_kind": "provider_last_seen" if outcome.get("last_seen_at") else "market_updated"}
                    key = player.casefold()
                    seen = timestamp(updated)
                    previous = players.get(key)
                    if previous is None or seen > previous[0]:
                        players[key] = (seen, row, False)
                    elif seen == previous[0] and price != previous[1]["odds"]:
                        players[key] = (seen, previous[1], True)
        candidates = [row for _, row, conflicting in players.values() if not conflicting]
        # Among valid American prices, the smaller signed price implies a higher chance.
        rows.extend(sorted(candidates, key=lambda row: (row["odds"], row["player"].casefold())))
    return rows


def current_week_matchups(path):
    try:
        schedule = json.loads(path.read_text())
    except (OSError, ValueError):
        return None
    if not isinstance(schedule, dict) or schedule.get("status") != "ok" or not isinstance(schedule.get("games"), list):
        return None
    week = []
    for game in schedule["games"]:
        if not isinstance(game, dict) or game.get("schedule_week") != "current" or game.get("state") != "pre":
            continue
        start = timestamp(game.get("start"))
        sides = [game.get(k) for k in ("away", "home")]
        if not all(isinstance(side, dict) and isinstance(side.get("name"), str)
                   and side["name"].strip() for side in sides):
            continue
        away, home = (side["name"] for side in sides)
        if start is not None:
            week.append((f"{away.strip()} @ {home.strip()}".casefold(), start))
    return week


def collect_propline(key, primary, now):
    query = urlencode({"markets": TD_MARKET, "bookmakers": "fanduel", "max_age": 900})
    request = Request(f"{PROPLINE_URL}?{query}", headers={"Accept": "application/json", "X-API-Key": key})
    with urlopen(request, timeout=20) as response:
        return propline_td_rows(json.load(response), primary, now, current_week_matchups(SCHEDULE))


def coverage_ledger(schedule, rows, trace, provider_status, now):
    """Cover the published upcoming schedule, without inferring unattempted quotes."""
    result = []
    def key(event, start):
        return " ".join(event.casefold().split()), timestamp(start)

    def close(left, right):
        return left[0] == right[0] and left[1] and right[1] and abs(left[1] - right[1]) <= timedelta(minutes=30)

    listing = [(key(f"{e.get('away_team', '')} @ {e.get('home_team', '')}", e["commence_time"]), e["id"])
               for e in trace.get("listing", [])]
    schedule_rows = schedule.get("games") if isinstance(schedule, dict) else None
    games = []
    for game in schedule_rows if isinstance(schedule_rows, list) else []:
        if not isinstance(game, dict):
            continue
        start = timestamp(game.get("start"))
        if not start or start <= now or game.get("state") != "pre":
            continue
        sides = [game.get(k) for k in ("away", "home")]
        if not all(isinstance(side, dict) and isinstance(side.get("name"), str)
                   and side["name"].strip() for side in sides):
            continue
        matchup = f"{sides[0]['name']} @ {sides[1]['name']}"
        games.append((game, matchup, start, key(matchup, start.isoformat())))

    evidence = [defaultdict(list) for _ in games]
    ambiguous = [set() for _ in games]
    for row in rows:
        if not isinstance(row, dict) or not isinstance(row.get("event"), str):
            continue
        market = row.get("market")
        if market not in (*GAME_MARKETS, *MARKETS.split(",")):
            continue
        if market not in GAME_MARKETS and not (isinstance(row.get("player"), str) and row["player"].strip()):
            continue
        if market == TD_MARKET and (str(row.get("side")).strip().casefold() != "yes" or row.get("line") is not None):
            continue
        match = key(row["event"], row.get("commence_time"))
        candidate = [idx for idx, (_, _, _, game_key) in enumerate(games) if close(match, game_key)]
        source = row.get("provider", "The Odds API"), market
        if len(candidate) != 1:
            for idx in candidate:
                ambiguous[idx].add(source)
            continue
        evidence[candidate[0]][source].append(row)

    for idx, (game, matchup, start, game_key) in enumerate(games):
        ids = {eid for match, eid in listing if close(match, game_key)}
        eid = next(iter(ids)) if len(ids) == 1 else None
        counts = defaultdict(int)
        age_status = {}
        for source, matched in evidence[idx].items():
            provider_ids = {r.get("provider_event_id") for r in matched if r.get("provider_event_id")}
            if len(provider_ids) > 1 or source[0] == "The Odds API" and (
                    len(ids) > 1 or eid and provider_ids and provider_ids != {eid}):
                ambiguous[idx].add(source)
                continue
            counts[source] = sum(fresh_quote(row.get("bookmaker_updated"), now) for row in matched)
            if not counts[source]:
                age_status[source] = ("stale" if any(timestamp(row.get("bookmaker_updated")) is not None
                                                     for row in matched) else "timestamp_unknown")
        for provider in ("The Odds API", "PropLine"):
            for market in (*GAME_MARKETS, *MARKETS.split(",")):
                count = counts[provider, market]
                state = provider_status[provider]
                if (provider, market) in ambiguous[idx] or provider == "The Odds API" and len(ids) > 1:
                    status, count = "ambiguous_identity", 0
                elif count:
                    status = "available"
                elif (provider, market) in age_status:
                    status = age_status[provider, market]
                elif provider == "PropLine":
                    if market != TD_MARKET:
                        status = "unsupported_market"
                    elif counts["The Odds API", TD_MARKET]:
                        status = "fallback_not_needed"
                    elif state in ("failed", "not_configured"):
                        status = state
                    elif game.get("schedule_week") != "current":
                        status = "outside_window"
                    else:
                        status = "no_quotes"
                elif state in ("failed", "not_configured"):
                    status = state
                elif market in GAME_MARKETS:
                    status = trace.get("main", "not_attempted") if start <= now + timedelta(days=8) else "outside_window"
                elif start > now + MAX_LOOKAHEAD:
                    status = "outside_window"
                elif not eid:
                    status = "not_attempted"
                elif eid not in trace.get("eligible", set()):
                    status = "event_cap"
                elif eid not in trace.get("selected", set()):
                    status = "credit_limited"
                else:
                    status = trace.get("attempts", {}).get(eid, {}).get(market, "not_attempted")
                result.append({"event": matchup, "event_id": str(game.get("id") or ""),
                               "commence_time": start.isoformat(), "market": market, "provider": provider,
                               "status": status, "row_count": count})
    return result


def main():
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    now = datetime.now(timezone.utc)
    key = os.environ.get("ODDS_API_KEY", "").strip()
    backup_key = os.environ.get("PROPLINE_API_KEY", "").strip()
    trace = {}
    providers = {"The Odds API": "not_configured", "PropLine": "not_configured"}
    result = {"status": "not_configured", "markets": []}
    if key:
        try:
            result = collect(key, now, trace)
            providers["The Odds API"] = ("partial" if result["events_failed"] or trace["main"] == "failed"
                                         else "ok")
        except Exception as error:
            providers['The Odds API'] = 'failed'
            report_odds_error('event list', error)
            result["status"] = "fetch_failed"
    else:
        print("Primary odds feed is not configured.")

    if backup_key:
        try:
            additions = collect_propline(backup_key, result["markets"], now)
            providers["PropLine"] = "ok"
            result["markets"].extend(additions)
            if additions:
                result["status"] = "ok"
            print(f"PropLine provided {len(additions)} FanDuel Anytime TD prices for display.")
        except (OSError, ValueError, TypeError, AttributeError) as error:
            status = f" HTTP {error.code}" if isinstance(error, HTTPError) else ""
            providers["PropLine"] = "failed"
            print(f"PropLine backup request failed.{status}")
            if result["status"] == "not_configured":
                result["status"] = "fetch_failed"

    try:
        schedule = json.loads(SCHEDULE.read_text())
    except (OSError, ValueError):
        schedule = {}
    if not isinstance(schedule, dict):
        schedule = {}
    rows = result["markets"] + result.get("game_markets", [])
    sources = sorted({row.get("provider", "The Odds API") for row in rows})
    result.update(updated_at=now.isoformat(), source=", ".join(sources) or "unavailable",
                  provider_status=providers, coverage_schedule_status=schedule.get("status", "unavailable"),
                  coverage=coverage_ledger(schedule, rows, trace, providers, now))
    OUTPUT.write_text(json.dumps(result, indent=2, allow_nan=False))
    print(f"Published {len(result['markets'])} FanDuel outcomes.")


if __name__ == "__main__":
    main()
