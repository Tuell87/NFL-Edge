#!/usr/bin/env python3
"""Offline research-only NFL player-stat threshold replay.

Uses final observed category rows from the existing history.json contract.
Never fetches providers, powers an app forecast, or determines bet value.
"""
import argparse
from collections import Counter, defaultdict
from datetime import datetime, date, timedelta, timezone
import json
import math
from pathlib import Path
import re

# Fixed before reading results; thresholds are illustrative half-unit cuts,
# not sportsbook offers. No threshold or candidate tuning on holdout results.
MARKETS = {
    "receptions": ("receiving", "REC", (1.5, 3.5, 5.5)),
    "receiving_targets": ("receiving", "TGTS", (2.5, 4.5, 6.5, 8.5)),
    "rushing_attempts": ("rushing", "CAR", (4.5, 9.5, 14.5, 19.5)),
    "passing_yards": ("passing", "YDS", (149.5, 199.5, 249.5, 299.5)),
    "passing_attempts": ("passing", "ATT", (14.5, 24.5, 34.5)),
    "passing_completions": ("passing", "C", (9.5, 14.5, 19.5, 24.5)),
    "passing_touchdowns": ("passing", "TD", (0.5, 1.5, 2.5)),
    "interceptions_thrown": ("passing", "INT", (0.5, 1.5)),
}
HOLDOUT_START = date(2026, 9, 1)
MIN_PRIOR = 5
RECENT_GAMES = 8
PRIOR_STRENGTH = 4
# Exclude both same UTC date and immediately preceding UTC date. We have
# kickoff timestamps, not historical final/as-of timestamps. This conservative
# replay embargo reduces overlap risk; it does NOT prove point-in-time data.
EMBARGO_DAYS = 1
MIN_HOLDOUT_ROWS = 30
MIN_HOLDOUT_DATES = 4
SEASON_WINDOW_MONTHS = (1, 2, 9, 10, 11, 12)


def timestamp(value):
    if not isinstance(value, str):
        return None
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
        return parsed.astimezone(timezone.utc) if parsed.tzinfo is not None else None
    except (ValueError, OverflowError):
        return None


def identifier(value):
    if type(value) is int and value > 0:
        return str(value)
    if isinstance(value, str) and value.strip():
        return value.strip()
    return None


def count(value, signed=False):
    """Parse only an actual integral field, not blank, boolean, float or sentinel."""
    if type(value) is int:
        return value if signed or value >= 0 else None
    if not isinstance(value, str):
        return None
    pattern = r"-?[0-9]+" if signed else r"[0-9]+"
    if not re.fullmatch(pattern, value.strip()):
        return None
    try:
        return int(value)
    except ValueError:
        return None


def pass_pair(value):
    if not isinstance(value, str):
        return None
    match = re.fullmatch(r"([0-9]+)/([0-9]+)", value.strip())
    if not match:
        return None
    try:
        completions, attempts = map(int, match.groups())
    except ValueError:
        return None
    return (completions, attempts) if completions <= attempts else None


def stat_value(row, market):
    """Return a value plus a status for the requested stat. Never infer a zero."""
    category, label, _ = MARKETS[market]
    stats = row["stats"]
    if category == "passing" and label in ("C", "ATT"):
        raw = stats.get("C/ATT")
        pair = pass_pair(raw)
        if pair is None:
            return None, "missing_field" if raw is None else "invalid_field"
        return pair[0 if label == "C" else 1], "observed"
    raw = stats.get(label)
    value = count(raw, signed=(market == "passing_yards"))
    if value is None:
        return None, "missing_field" if raw is None else "invalid_field"
    if category == "receiving":
        rec, targets = count(stats.get("REC")), count(stats.get("TGTS"))
        if rec is not None and targets is not None and rec > targets:
            return None, "inconsistent_fields"
    if category == "passing":
        pair = pass_pair(stats.get("C/ATT"))
        if pair is not None:
            completions, attempts = pair
            if label == "YDS" and attempts == 0 and value != 0:
                return None, "inconsistent_fields"
            if label == "TD" and value > completions:
                return None, "inconsistent_fields"
            if label == "INT" and value > attempts - completions:
                return None, "inconsistent_fields"
    return value, "observed"


def validated_rows(rows, checked_at):
    """Deduplicate stable event/player/category and drop ambiguous event/player identities."""
    records = {}
    bad_keys = set()
    ev_dates = defaultdict(set)
    player_teams = defaultdict(set)
    diagnostics = Counter()
    categories = {definition[0] for definition in MARKETS.values()}
    for row in rows:
        if not isinstance(row, dict):
            diagnostics["invalid_row"] += 1
            continue
        cat = str(row.get("category") or "").lower().strip()
        if cat not in categories:
            diagnostics["other_category"] += 1
            continue
        event, player = identifier(row.get("event_id")), identifier(row.get("player_id"))
        team = row.get("team")
        start = timestamp(row.get("game_date"))
        stats = row.get("stats")
        if not event or not player:
            diagnostics["invalid_identity_or_date"] += 1
            continue
        key = (event, player, cat)
        if not isinstance(team, str) or not team.strip() or start is None or start >= checked_at:
            bad_keys.add(key)
            diagnostics["invalid_identity_or_date"] += 1
            continue
        ev_dates[event].add(start)
        player_teams[event, player].add(team.strip())
        if not isinstance(stats, dict):
            bad_keys.add(key)
            diagnostics["invalid_stats_object"] += 1
            continue
        signature = (start, team.strip(), stats)
        if key in records:
            diagnostics["duplicate_rows"] += 1
            if records[key][0] != signature:
                bad_keys.add(key)
                diagnostics["conflicting_duplicate_rows"] += 1
        else:
            records[key] = (signature, row)
    good = []
    for key, ((start, team, _), row) in records.items():
        event, player, cat = key
        if key in bad_keys or len(ev_dates[event]) != 1 or len(player_teams[event, player]) != 1:
            diagnostics["excluded_ambiguous_keys"] += 1
            continue
        good.append((event, player, cat, start.date(), row))
    diagnostics["valid_category_rows"] = len(good)
    return good, dict(sorted(diagnostics.items()))


def probability(values, line, prior=.5):
    return (sum(value > line for value in values) + PRIOR_STRENGTH * prior) / (
        len(values) + PRIOR_STRENGTH
    )


def scores(pairs):
    n = len(pairs)
    if not n:
        return {"brier": None, "log_loss": None, "mean_probability": None}
    return {
        "brier": round(sum((p - y) ** 2 for p, y in pairs) / n, 6),
        "log_loss": round(-sum(math.log(p) if y else math.log1p(-p) for p, y in pairs) / n, 6),
        "mean_probability": round(sum(p for p, _ in pairs) / n, 6),
    }


def calibration(pairs):
    bins = [[] for _ in range(5)]
    for p, y in pairs:
        bins[min(int(p * 5), 4)].append((p, y))
    return [
        {
            "lower": index / 5, "upper": (index + 1) / 5,
            "observations": len(bucket),
            "mean_probability": round(sum(p for p, _ in bucket) / len(bucket), 6) if bucket else None,
            "observed_rate": round(sum(y for _, y in bucket) / len(bucket), 6) if bucket else None,
        }
        for index, bucket in enumerate(bins)
    ]


def evaluate(document, holdout_start=HOLDOUT_START):
    result = {
        "status": "unavailable",
        "prediction_ready": False, "research_only": True,
        "holdout_start": holdout_start.isoformat(),
        "minimum_player_prior_games": MIN_PRIOR,
        "recent_max_games": RECENT_GAMES,
        "embargo_full_utc_days": EMBARGO_DAYS,
        "eligible_calendar_months": list(SEASON_WINDOW_MONTHS),
        "method": {
            "baseline": "Expanding player-history empirical Beta(2,2) smoothing",
            "candidate": "Eight most recent eligible player games, four-observation shrinkage to pre-holdout population rate",
            "reference": "Frozen pre-holdout pooled empirical Beta(2,2) rate",
        },
        "markets": {},
        "limitations": [
            "Conditional on observed category box-score rows; no inference of participation or missing as zero.",
            "Retrospective final-score data replay, not time-stamped pregame forecasts. Fixed cutoff and full UTC-day embargo reduce leakage but do not prove point-in-time data availability.",
            "Calendar eligibility is September–February; March–August rows are excluded because source rows do not identify official game type. This is not certified regular/postseason coverage.",
            "Illustrative half-unit lines only; no real quotes, vig, settlement, injury clearance, opponent or betting edge.",
            "Holdout observations are correlated across events, players and lines; calibration bins are descriptive, not confidence or proof of improvement.",
            "Production predictions remain disabled; prospective time-stamped validation and independent availability are required before considering a release.",
        ],
    }
    if not isinstance(document, dict) or document.get("status") != "ok" or not isinstance(document.get("rows"), list):
        return result
    checked_at = timestamp(document.get("checked_at"))
    if checked_at is None:
        return result
    result["history_checked_at"] = checked_at.isoformat()
    result["input_rows"] = len(document["rows"])
    good, diagnostics = validated_rows(document["rows"], checked_at)
    eligible = [record for record in good if record[3].month in SEASON_WINDOW_MONTHS]
    diagnostics["excluded_calendar_rows"] = len(good) - len(eligible)
    diagnostics["eligible_category_rows"] = len(eligible)
    result["row_diagnostics"] = diagnostics
    has_scores = False

    for market, (category, _, lines) in MARKETS.items():
        grouped = defaultdict(list)
        readiness = Counter()
        for event, player, cat, day, row in eligible:
            if cat != category:
                continue
            value, status = stat_value(row, market)
            readiness[status] += 1
            if value is not None:
                grouped[player].append((day, event, value))

        # Freeze pooled empirical rate before holdout; never include any
        # holdout or embargo-date outcome in the market's prior.
        frozen_values = [value for games in grouped.values() for day, _, value in games
                         if day < holdout_start - timedelta(days=EMBARGO_DAYS)]
        frozen = {line: probability(frozen_values, line) for line in lines}
        paired = {line: [] for line in lines}
        excluded = Counter()
        evaluated = set()
        games_eval, players_eval, days_eval = set(), set(), set()
        holdout_rows = 0
        for player, games in grouped.items():
            ordered = sorted(games)
            for day, event, actual in ordered:
                if day < holdout_start:
                    continue
                holdout_rows += 1
                prior = [value for old_day, _, value in ordered
                         if old_day < day - timedelta(days=EMBARGO_DAYS)]
                if len(frozen_values) == 0:
                    excluded["no_pre_holdout_pool"] += 1
                    continue
                if len(prior) < MIN_PRIOR:
                    excluded["insufficient_prior_games"] += 1
                    continue
                evaluated.add((player, event))
                players_eval.add(player)
                games_eval.add(event)
                days_eval.add(day)
                for line in lines:
                    y = int(actual > line)
                    baseline = probability(prior, line)
                    candidate = probability(prior[-RECENT_GAMES:], line, frozen[line])
                    paired[line].append((baseline, candidate, frozen[line], y))
        metrics = []
        for line, triples in paired.items():
            n = len(triples)
            baseline_pairs = [(b, y) for b, _, _, y in triples]
            candidate_pairs = [(c, y) for _, c, _, y in triples]
            reference_pairs = [(r, y) for _, _, r, y in triples]
            b, c, r = scores(baseline_pairs), scores(candidate_pairs), scores(reference_pairs)
            metrics.append({
                "line": line, "observations": n,
                "evidence_status": ("preliminary" if n >= MIN_HOLDOUT_ROWS and len(days_eval) >= MIN_HOLDOUT_DATES
                                    else "insufficient_holdout_evidence"),
                "observed_over_rate": round(sum(y for _, _, _, y in triples) / n, 6) if n else None,
                "frozen_population_probability": round(frozen[line], 6) if frozen_values else None,
                "baseline": b, "candidate": c, "population_reference": r,
                "baseline_minus_candidate_brier": round(b["brier"] - c["brier"], 6) if n else None,
                "baseline_minus_candidate_log_loss": round(b["log_loss"] - c["log_loss"], 6) if n else None,
                "baseline_calibration": calibration(baseline_pairs),
                "candidate_calibration": calibration(candidate_pairs),
            })
        has_scores |= bool(evaluated)
        result["markets"][market] = {
            "category": category, "label": MARKETS[market][1],
            "data_readiness": dict(sorted(readiness.items())),
            "frozen_pre_holdout_population_rows": len(frozen_values),
            "valid_holdout_rows": holdout_rows,
            "evaluated_player_games": len(evaluated),
            "evaluated_events": len(games_eval),
            "evaluated_players": len(players_eval),
            "evaluated_utc_dates": len(days_eval),
            "excluded_holdout_rows": dict(sorted(excluded.items())),
            "metrics": metrics,
        }
    result["status"] = "ok" if has_scores else "insufficient_data"
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--history", type=Path, required=True, help="Existing final observed history.json")
    parser.add_argument("--holdout-start", type=date.fromisoformat, default=HOLDOUT_START)
    parser.add_argument("--output", type=Path, help="Optional local report path; otherwise write JSON to stdout")
    args = parser.parse_args()
    try:
        document = json.loads(args.history.read_text(encoding="utf-8"))
    except (OSError, UnicodeError, ValueError, TypeError):
        document = None
    result = evaluate(document, args.holdout_start)
    payload = json.dumps(result, indent=2, allow_nan=False) + "\n"
    if args.output:
        args.output.write_text(payload, encoding="utf-8")
    else:
        print(payload, end="")
    return 2 if result["status"] == "unavailable" else 0


if __name__ == "__main__":
    raise SystemExit(main())
