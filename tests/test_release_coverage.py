import importlib.util
from datetime import datetime, timedelta, timezone
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit
import unittest
from unittest.mock import patch
from urllib.error import HTTPError

def load(name):
    spec = importlib.util.spec_from_file_location(name, f"scripts/{name}.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod

odds = load("fetch_odds")
integrity = load("build_feed_integrity")
manifest = load("build_release_manifest")
live = load("check_live_pages")
NOW = datetime(2026, 12, 16, tzinfo=timezone.utc)
START = (NOW + timedelta(hours=2)).isoformat()
GAME = {"id": "espn-1", "home": {"name": "Home"}, "away": {"name": "Away"},
        "start": START, "schedule_week": "current", "state": "pre"}

class ReleaseCoverage(unittest.TestCase):
    def test_same_sha_old_manifest_and_mixed_files_fail(self):
        with TemporaryDirectory() as folder:
            root = Path(folder)
            (root / "data").mkdir()
            (root / "index.html").write_text("new")
            (root / "data/research_status.json").write_text("{}")
            target = manifest.write_manifest(root, "commit", "1", "1")
            old = target.read_bytes()
            manifest.write_manifest(root, "commit", "1", "2")
            expected = target.read_bytes()
            fixtures = {"/NFL-Edge/" + str(p.relative_to(root)): p.read_bytes()
                        for p in root.rglob("*") if p.is_file()}
            fixtures["/NFL-Edge/"] = fixtures["/NFL-Edge/index.html"]
            def transport(url):
                self.assertEqual(urlsplit(url).query, "")
                return fixtures[urlsplit(url).path], ""
            self.assertEqual(live.verify_release_bytes("https://example.test/NFL-Edge/", expected, transport), [])
            fixtures["/NFL-Edge/data/release_manifest.json"] = old
            fixtures["/NFL-Edge/data/research_status.json"] = b'{"stale":true}'
            self.assertEqual(live.verify_release_bytes("https://example.test/NFL-Edge/", expected, transport),
                             ["data/release_manifest.json: release bytes mismatch",
                              "data/research_status.json: release bytes mismatch"])

    def test_coverage_keeps_failure_and_fallback_separate(self):
        rows = [{"event": "Away @ Home", "commence_time": START, "market": odds.TD_MARKET,
                 "provider": "PropLine", "side": "Yes", "player": "P", "bookmaker_updated": NOW.isoformat()}]
        result = odds.coverage_ledger({"games": [GAME]}, rows, {},
                                      {"The Odds API": "failed", "PropLine": "ok"}, NOW)
        states = {(r["provider"], r["market"]): (r["status"], r["row_count"]) for r in result}
        self.assertEqual(states["The Odds API", odds.TD_MARKET], ("failed", 0))
        self.assertEqual(states["PropLine", odds.TD_MARKET], ("available", 1))
        self.assertEqual(states["PropLine", "player_rush_yds"], ("unsupported_market", 0))

    def test_not_attempted_reasons_are_distinct(self):
        listing = {"id": "book-1", "away_team": "Away", "home_team": "Home", "commence_time": START}
        trace = {"listing": [listing], "eligible": {"book-1"}, "selected": {"book-1"},
                 "attempts": {"book-1": {odds.TD_MARKET: "failed", "player_reception_yds": "market_limited"}}}
        for selected, expected in [({"book-1"}, "failed"), (set(), "credit_limited")]:
            trace["selected"] = selected
            rows = odds.coverage_ledger({"games": [GAME]}, [], trace,
                                        {"The Odds API": "partial", "PropLine": "not_configured"}, NOW)
            result = {r["market"]: r["status"] for r in rows if r["provider"] == "The Odds API"}
            self.assertEqual(result[odds.TD_MARKET], expected)
            if selected:
                self.assertEqual(result["player_reception_yds"], "market_limited")

    def test_quote_age_and_ambiguous_schedule_report_without_counts(self):
        statuses = {"The Odds API": "ok", "PropLine": "not_configured"}
        row = {"event": "Away @ Home", "commence_time": START, "market": odds.TD_MARKET,
               "provider": "The Odds API", "side": "Yes", "player": "P"}
        for updated, expected in [(None, "timestamp_unknown"),
                                  ((NOW - timedelta(days=2)).isoformat(), "stale")]:
            ledger = odds.coverage_ledger({"games": [GAME, 4, {"start": START}]},
                                          [dict(row, bookmaker_updated=updated)], {}, statuses, NOW)
            self.assertEqual([(r["status"], r["row_count"]) for r in ledger
                              if r["market"] == odds.TD_MARKET and r["provider"] == "The Odds API"],
                             [(expected, 0)])
        later = dict(GAME, id="espn-2", start=(NOW + timedelta(hours=2, minutes=15)).isoformat())
        ledger = odds.coverage_ledger({"games": [GAME, later]},
                                      [dict(row, bookmaker_updated=NOW.isoformat())], {}, statuses, NOW)
        self.assertEqual([(r["status"], r["row_count"]) for r in ledger
                          if r["market"] == odds.TD_MARKET and r["provider"] == "The Odds API"],
                         [("ambiguous_identity", 0), ("ambiguous_identity", 0)])
        self.assertEqual(odds.coverage_ledger([], [row], {}, statuses, NOW), [])

    def test_matchup_identity_reconciles_dates_teams_and_id(self):
        exact = {"event_id": GAME["id"], "game_start": START, "team": "Home", "opponent": "Away",
                 "player_id": "p", "prediction_ready": False}
        rows = [exact, dict(exact, event_id="wrong"), dict(exact, opponent="Other"),
                dict(exact, game_start=NOW.isoformat()), dict(exact, event_id="")]
        result = integrity.build({}, {"games": [GAME]}, {}, {"matchups": rows}, NOW)
        self.assertEqual(result["unmatched_upcoming_matchup_rows"], 4)
        self.assertIn("upcoming_matchup_schedule_identity_mismatch", result["warnings"])

    def test_aborted_first_request_does_not_claim_second_returned_empty(self):
        another_start = (NOW + timedelta(hours=3)).isoformat()
        second_game = dict(GAME, id="espn-2", start=another_start, away={"name": "Visitor"})
        listing = [
            {"id": "book-1", "away_team": "Away", "home_team": "Home", "commence_time": START},
            {"id": "book-2", "away_team": "Visitor", "home_team": "Home", "commence_time": another_start},
        ]
        def request(path, *_args, **_kwargs):
            if path == "/events":
                return listing
            if path == "/events/book-1/odds":
                raise HTTPError("https://example.test", 429, "Test rate limit", {}, None)
            raise AssertionError(f"Unexpected collection attempt: {path}")
        trace = {}
        with patch.object(odds, "request", side_effect=request), patch.object(odds, "credit_budget", return_value=2):
            result = odds.collect("synthetic-key", NOW, trace)
        self.assertEqual((result["events_checked"], result["events_failed"]), (1, 1))
        records = odds.coverage_ledger({"games": [GAME, second_game]}, [], trace,
                                      {"The Odds API": "partial", "PropLine": "not_configured"}, NOW)
        self.assertEqual({r["event_id"]: r["status"] for r in records if
                          r["provider"] == "The Odds API" and r["market"] == odds.TD_MARKET},
                         {"espn-1": "failed", "espn-2": "not_attempted"})
