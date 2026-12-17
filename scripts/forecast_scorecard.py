import argparse
from collections import Counter, defaultdict
from datetime import datetime, timezone
import hashlib
import json
import math
import re
from pathlib import Path

from evaluate_probabilities import estimate, parse_yards, THRESHOLDS
from observations import unique_rows

MARKETS = {"receiving": "player_reception_yds", "rushing": "player_rush_yds"}
MAX_GAMES = 16
MAX_BYTES = 50_000_000

def time(value):
    try:
        t = datetime.fromisoformat(value.replace("Z", "+00:00"))
        return t.astimezone(timezone.utc) if t.tzinfo else None
    except (AttributeError, ValueError, OverflowError):
        return None

def name(value):
    return " ".join(str(value or "").casefold().split())

def events(feed):
    groups = defaultdict(list)
    for row in feed.get("games", []):
        groups[str(row["id"])].append(row)
    return {k: rows[0] for k, rows in groups.items() if len(rows) == 1}

def capture(games, history, roster, odds, now, cohort):
    if cohort not in (30, 90):
        raise ValueError("Unknown capture cohort")
    for f in (games, history, roster):
        checked = time(f.get("checked_at"))
        if f.get("status") != "ok" or not checked or not 0 <= (now - checked).total_seconds() <= 86400:
            raise ValueError("Required feed unavailable, stale, or future")
    all_games = events(games)
    pending = {k for k, v in all_games.items() if v.get("state") == "pre"}
    eligible = []
    for k, g in all_games.items():
        start = time(g.get("start"))
        if k in pending and start and cohort - 10 <= (start-now).total_seconds()/60 <= cohort + 10:
            eligible.append((start, k, g))
    eligible.sort()
    samples = defaultdict(list)
    for row in unique_rows(history["rows"]):
        start = time(row.get("game_date"))
        parsed = parse_yards(row)
        if start and start < now and parsed and str(row["event_id"]) not in pending:
            samples[str(row["player_id"]), MARKETS[parsed[0]]].append((start, str(row["event_id"]), parsed[1]))
    teams, player_teams = defaultdict(list), defaultdict(set)
    for r in roster["teams"]:
        if r.get("status") == "listed":
            teams[r["team"]].append(r["athletes"])
            for player in r["athletes"]:
                player_teams[str(player["player_id"])].add(r["team"])
    output, reasons = [], Counter()
    odds_checked = time(odds.get("updated_at"))
    odds_rows = odds.get("markets", []) if odds.get("status") == "ok" and odds_checked and 0 <= (now-odds_checked).total_seconds() <= 3600 else []
    prices = defaultdict(set)
    for r in odds_rows:
        start = time(r.get("commence_time"))
        updated = time(r.get("bookmaker_updated"))
        line, price = r.get("line"), r.get("odds")
        if (r.get("market") not in MARKETS.values() or r.get("side") != "Over" or
            not start or start <= now or not updated or not 0 <= (now-updated).total_seconds() <= 3600 or
            type(line) not in (int, float) or line % 1 != .5 or type(price) is not int or
            not 100 <= abs(price) <= 2**53-1):
            continue
        prices[name(r.get("event")),start,name(r.get("player")),r["market"]].add(
            (line, price, updated.isoformat(), r.get("book") or "fanduel", r.get("provider") or "The Odds API"))
    for start, eid, g in eligible[:MAX_GAMES]:
        away, home = g["away"]["name"], g["home"]["name"]
        if away == home or len(teams[away]) != 1 or len(teams[home]) != 1:
            reasons["missing_or_ambiguous_roster"] += 1
            continue
        players = teams[away][0] + teams[home][0]
        ids = Counter(str(p["player_id"]) for p in players)
        names = Counter(name(p["player"]) for p in players)
        for p in players:
            pid, player = str(p["player_id"]), p["player"]
            if ids[pid] != 1 or len(player_teams[pid]) != 1:
                reasons["ambiguous_roster_player"] += 1
                continue
            for market in MARKETS.values():
                yards = [x[2] for x in sorted(samples[pid, market])]
                if len(yards) < 5:
                    reasons["insufficient_history"] += 1
                    continue
                offers = defaultdict(set)
                if names[name(player)] == 1:
                    for line, price, updated, book, provider in prices[name(f"{away} @ {home}"), start, name(player), market]:
                        offers[line].add((price, updated, book, provider))
                for line in sorted(set(THRESHOLDS) | set(offers)):
                    offer = None
                    if len(offers[line]) == 1:
                        price, updated, book, provider = next(iter(offers[line]))
                        offer = dict(price=price, updated_at=updated, book=book, provider=provider)
                    elif offers[line]:
                        reasons["conflicting_quote"] += 1
                    output.append(dict(event_id=eid,kickoff=start.isoformat(),player_id=pid,market=market,
                                       line=line,existing=estimate(yards,line),v2=estimate(yards[-8:],line),quote=offer))
    return dict(schema=1, research_only=True, issued_at=now.isoformat(), cohort_minutes=cohort,
                games_eligible=len(eligible), games_capped=max(0,len(eligible)-MAX_GAMES),
                capture_reasons=dict(reasons), forecasts=output)

def settle(report, games, history):
    issued = time(report.get("issued_at"))
    gtime, htime = time(games.get("checked_at")), time(history.get("checked_at"))
    if (report.get("schema") != 1 or report.get("research_only") is not True or not issued or
        any(not t or t <= issued for t in (gtime,htime)) or
        games.get("status") != "ok" or history.get("status") != "ok"):
        raise ValueError("Expected a frozen forecast and independently dated final schedule and history")
    final = events(games)
    source = defaultdict(set)
    presence = set()
    for row in history["rows"]:
        eid, pid = str(row.get("event_id") or ""), str(row.get("player_id") or "")
        presence.add((eid,pid))
        if row.get("category") in MARKETS:
            parsed = parse_yards(row)
            source[eid,pid,MARKETS[row["category"]]].add((time(row.get("game_date")), parsed[1] if parsed else None))
    counts, reasons, priced_reasons = Counter(), Counter(), Counter()
    seen, groups = set(), defaultdict(list)
    for row in report["forecasts"]:
        eid, pid, market = str(row["event_id"]),str(row["player_id"]),row["market"]
        start, line, quote = time(row["kickoff"]),row["line"],row["quote"]
        key = (eid,pid,market,start,line)
        if key in seen:
            raise ValueError("Duplicate forecast identity")
        seen.add(key)
        counts["issued"] += 1
        if quote:
            counts["priced"] += 1
        reason = None
        game = final.get(eid)
        if market not in MARKETS.values():
            reason = "unsupported_market"
        elif not start or issued >= start:
            reason = "not_prekickoff"
        elif type(line) not in (int,float) or line % 1 != .5:
            reason = "unsupported_line"
        elif quote and (not time(quote.get("updated_at")) or time(quote["updated_at"]) > issued):
            reason = "invalid_quote_time"
        elif not game or game.get("state") != "post" or str(game.get("status", "")).casefold().split("/")[0].strip() != "final":
            reason = "final_unverified"
        elif time(game.get("start")) != start:
            reason = "kickoff_changed"
        elif min(gtime,htime) <= start:
            reason = "settlement_snapshot_too_early"
        else:
            actual = source[eid,pid,market]
            if not actual:
                reason = "target_stat_absent" if (eid,pid) in presence else "participation_unverified"
            elif len(actual) != 1:
                reason = "conflicting_stat"
            else:
                actual_time, yards = next(iter(actual))
                if actual_time != start or yards is None or not math.isfinite(yards):
                    reason = "invalid_stat"
                else:
                    counts["exact_matched"] += 1
                    counts["priced_exact_matched"] += bool(quote)
                    if not all(type(row[m]) in (int,float) and 0 < row[m] < 1 for m in ("existing","v2")):
                        reason = "invalid_probability"
        if reason:
            reasons[reason] += 1
            if quote:
                priced_reasons[reason] += 1
            continue
        counts["settled"] += 1
        counts["priced_settled"] += bool(quote)
        for scope in ("all_thresholds", "priced_thresholds") if quote else ("all_thresholds",):
            groups[scope,market,line].append((eid,pid,int(yards > line),row["existing"],row["v2"]))
    metrics = []
    for (scope, market, line), rows in sorted(groups.items()):
        metric = dict(scope=scope,market=market,line=line,n=len(rows),
                      games=len({x[0] for x in rows}),player_games=len({x[:2] for x in rows}))
        for model,i in (("existing",3),("v2",4)):
            metric[model] = dict(brier=math.fsum((r[i]-r[2])**2 for r in rows)/len(rows),
                log_loss=-math.fsum(math.log(r[i] if r[2] else 1-r[i]) for r in rows)/len(rows))
        metrics.append(metric)
    return dict(schema=1,research_only=True,issued_at=report["issued_at"],
                counts={k:counts[k] for k in ("issued","priced","exact_matched","priced_exact_matched","settled","priced_settled")},
                unsettled_reasons=dict(reasons),priced_unsettled_reasons=dict(priced_reasons),metrics=metrics)

def read(path):
    with path.open("rb") as f:
        data = f.read(MAX_BYTES+1)
    if len(data) > MAX_BYTES:
        raise ValueError("Input exceeds size cap")
    return json.loads(data), hashlib.sha256(data).hexdigest()

def manifest_provenance(directory, hashes, source_release):
    manifest, fingerprint = read(directory / "release_manifest.json")
    _, end_fingerprint = read(directory / "end_manifest.json")
    if not isinstance(manifest, dict) or fingerprint != end_fingerprint:
        raise ValueError("Published manifest changed during snapshot read")
    run_id, attempt = manifest.get("run_id"), manifest.get("run_attempt")
    files = manifest.get("files")
    if (manifest.get("release_sha") != source_release or not isinstance(files, dict) or
        not isinstance(run_id, str) or not re.fullmatch(r"[1-9][0-9]*", run_id) or
        not isinstance(attempt, str) or not re.fullmatch(r"[1-9][0-9]*", attempt) or
        not time(manifest.get("generated_at"))):
        raise ValueError("Invalid published release provenance")
    for key, digest in hashes.items():
        if files.get("data/" + key + ".json") != digest:
            raise ValueError("Published snapshot digest mismatch: " + key)
    return dict(release_sha=source_release, run_id=run_id, run_attempt=attempt,
                generated_at=manifest["generated_at"], manifest_sha256=fingerprint)


def main():
    parser = argparse.ArgumentParser(description="Capture and score research-only yardage forecasts")
    commands = parser.add_subparsers(dest="command", required=True)
    p = commands.add_parser("capture")
    p.add_argument("directory", type=Path)
    p.add_argument("output", type=Path)
    p.add_argument("--cohort", type=int, required=True, choices=(30,90))
    p = commands.add_parser("settle")
    p.add_argument("report", type=Path)
    p.add_argument("directory", type=Path)
    p.add_argument("output", type=Path)
    args = parser.parse_args()
    files = ["games","history","research_status"]
    if args.command == "capture":
        files += ["rosters","odds"]
    inputs, hashes = {}, {}
    for key in files:
        inputs[key], hashes[key] = read(args.directory / (key+".json"))
    release = inputs["research_status"].get("release_sha","")
    if not isinstance(release, str) or not re.fullmatch(r"[0-9a-f]{40}",release):
        raise ValueError("Published release SHA missing")
    provenance = manifest_provenance(args.directory, hashes, release)
    if args.command == "capture":
        out = capture(inputs["games"],inputs["history"],inputs["rosters"],inputs["odds"],
                      datetime.now(timezone.utc),args.cohort)
    else:
        frozen, hashes["forecast"] = read(args.report)
        out = settle(frozen,inputs["games"],inputs["history"])
        if not isinstance(frozen.get("source_manifest"), dict):
            raise ValueError("Frozen report has no verified release manifest")
        out["capture_source_manifest"] = frozen["source_manifest"]
    out.update(input_sha256=hashes,source_release_sha=release,source_manifest=provenance)
    with args.output.open("x") as f:
        json.dump(out,f,indent=2,allow_nan=False)
        f.write("\n")

if __name__ == "__main__":
    main()
