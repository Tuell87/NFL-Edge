import importlib.util
from io import BytesIO
from urllib.error import HTTPError
import json
import os
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("fetch_odds", "scripts/fetch_odds.py")
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)


class OddsCollectorTests(unittest.TestCase):
    def test_normalizes_only_fanduel(self):
        events = [{"home_team": "Home", "away_team": "Away", "commence_time": "2026-11-22T20:00:00Z"}]
        boards = [{"bookmakers": [
            {"key": "other", "markets": [{"key": "player_anytime_td", "outcomes": [{"price": 100}]}]},
            {"key": "fanduel", "last_update": "2026-11-22T19:00:00Z", "markets": [
                {"key": "player_anytime_td", "outcomes": [{"name": "Yes", "description": "Player A", "price": 135}]}]}]}]
        rows = mod.normalize(events, boards)
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["player"], "Player A")
        self.assertEqual(rows[0]["odds"], 135)
        self.assertEqual(rows[0]["event"], "Away @ Home")

    def test_td_consensus_uses_fresh_distinct_books_and_keeps_fanduel_price(self):
        now = datetime(2026, 11, 22, 19, tzinfo=timezone.utc)

        def book(key, price, updated):
            return {"key": key, "markets": [{"key": mod.TD_MARKET, "last_update": updated,
                    "outcomes": [{"name": "Yes", "description": "Player A", "price": price}]}]}

        board = {"bookmakers": [
            book("fanduel", 100, now.isoformat()),
            book("draftkings", -300, now.isoformat()),
            book("betmgm", 900, "2026-11-21T18:00:00Z"),
            book("caesars", -200, now.isoformat()),
            book("caesars", -400, now.isoformat()),
        ]}
        rows = mod.normalize([{}], [board], now)
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["odds"], 100)
        self.assertEqual(rows[0]["td_consensus"], {"chance": 0.625, "books": 2})

    def test_uses_market_timestamp_and_preserves_unknown_freshness(self):
        events = [{"home_team": "Home", "away_team": "Away"}]
        boards = [{"bookmakers": [{
            "key": "fanduel",
            "last_update": "2026-11-22T18:00:00Z",
            "markets": [
                {"key": "player_reception_yds", "last_update": "2026-11-22T19:00:00Z",
                 "outcomes": [{"price": -110}, {"price": -105}]},
                {"key": "player_rush_yds", "last_update": "2026-11-22T19:10:00Z",
                 "outcomes": [{"price": -115}]},
                {"key": "player_anytime_td", "outcomes": [{"price": 135}]},
            ],
        }]}]
        self.assertEqual(
            [row["bookmaker_updated"] for row in mod.normalize(events, boards)],
            ["2026-11-22T19:00:00Z", "2026-11-22T19:00:00Z", "2026-11-22T19:10:00Z", None],
        )

    def test_missing_key_publishes_not_configured_without_network(self):
        with tempfile.TemporaryDirectory() as tmp:
            with patch.object(mod, "OUTPUT", Path(tmp) / "odds.json"):
                with patch.dict(os.environ, {"ODDS_API_KEY": "", "PROPLINE_API_KEY": ""}):
                    with patch.object(mod, "request", side_effect=AssertionError("network should not be called")):
                        mod.main()
                body = json.loads((Path(tmp) / "odds.json").read_text())
                self.assertEqual(body["status"], "not_configured")
                self.assertEqual(body["markets"], [])

    def test_provider_error_logs_only_allowlisted_code_and_status(self):
        for code in ("OUT_OF_USAGE_CREDITS", "unexpected-secret-token"):
            error = HTTPError("https://example.test/?apiKey=secret", 401, "secret", {},
                              BytesIO(json.dumps({"error_code": code, "message": "secret"}).encode()))
            with self.subTest(code=code), patch("builtins.print") as printed:
                mod.report_odds_error("game odds", error)
                suffix = " (OUT_OF_USAGE_CREDITS)" if code == "OUT_OF_USAGE_CREDITS" else ""
                printed.assert_called_once_with(f"FanDuel game odds request failed: provider HTTP 401{suffix}.")

    def test_bad_prices_are_excluded(self):
        events = [{"home_team": "A", "away_team": "B"}]
        boards = [{"bookmakers": [{"key": "fanduel", "markets": [
            {"key": "player_anytime_td", "outcomes": [{"price": "not an odd"}, {"price": True}]}]}]}]
        self.assertEqual(mod.normalize(events, boards), [])


    def test_preserves_valid_event_when_other_event_fails_or_does_not_match(self):
        now = datetime(2026, 11, 22, tzinfo=timezone.utc)
        events = [
            {"id": key, "away_team": "Away", "home_team": "Home",
             "commence_time": f"2026-11-22T{hour:02}:00:00Z"}
            for key, hour in [("first", 5), ("second", 9)]
        ]
        board = {"id": "second", "bookmakers": [{"key": "fanduel", "markets": [
            {"key": "player_anytime_td", "outcomes": [
                {"price": 150, "description": "Player B"},
                {"price": 150.5, "description": "Invalid price"},
                {"price": 150, "point": float("nan"), "description": "Invalid line"},
            ]},
        ]}]}
        for bad in (OSError("failed request"), {"id": "wrong", "bookmakers": board["bookmakers"]}):
            responses = iter([events, bad, board])

            def request(path, key, *, quota=None, **params):
                if quota is not None:
                    quota.update(remaining=500, used=0)
                if path == "/odds":
                    return []
                response = next(responses)
                if isinstance(response, Exception):
                    raise response
                return response

            with self.subTest(bad=type(bad)), patch.object(mod, "request", side_effect=request):
                result = mod.collect("test-key", now)
                self.assertEqual(result["status"], "ok")
                self.assertEqual(result["events_failed"], 1)
                self.assertEqual([row["player"] for row in result["markets"]], ["Player B"])


    def test_quota_is_paced_and_preserves_reserve(self):
        for day, used, remaining, expected in [(1, 0, 500, 15), (1, 15, 485, 0),
                                               (30, 474, 26, 1), (30, 475, 25, 0),
                                               (30, 100, 19900, 375)]:
            with self.subTest(day=day, used=used):
                now = datetime(2026, 11, day, tzinfo=timezone.utc)
                self.assertEqual(mod.credit_budget(remaining, used, now), expected)

    def test_budget_pays_for_touchdown_coverage_before_other_markets(self):
        now = datetime(2026, 11, 1, tzinfo=timezone.utc)
        events = [{"id": str(hour), "commence_time": f"2026-11-01T{hour:02}:00:00Z"}
                  for hour in [13, 8, 3, 7]]
        selected = []

        def request(path, key, *, quota=None, **params):
            if quota is not None:
                quota.update(remaining=487, used=13)
                return events
            game = path.split("/")[2]
            selected.append((game, params["markets"]))
            return {"id": game, "bookmakers": []}

        with patch.object(mod, "request", side_effect=request):
            result = mod.collect("test-key", now)
        self.assertEqual(selected, [("3", mod.TD_MARKET), ("7", mod.TD_MARKET)])
        self.assertEqual(result["events_checked"], 2)
        self.assertEqual(result["coverage_note"], "credit_budget")


    def test_league_board_uses_one_bounded_request_and_publishes_game_markets_separately(self):
        now = datetime(2026, 11, 22, 19, tzinfo=timezone.utc)
        event = {"id": "one", "home_team": "Home", "away_team": "Away",
                 "commence_time": "2026-11-22T20:00:00Z"}
        book = {"key": "fanduel", "last_update": now.isoformat(), "markets": [
            {"key": "h2h", "outcomes": [{"name": "Home", "price": -220}]},
            {"key": "totals", "outcomes": [{"name": "Over", "price": -110, "point": 43.5}]},
        ]}
        with patch.object(mod, "request") as request:
            # Default quota has no usable credits unless the listing supplied headers.
            def collect_request(path, key, *, quota=None, **params):
                if quota is not None:
                    quota.update(remaining=500, used=0)
                return responses[path]

            responses = {"/events": [event], "/odds": [{**event, "bookmakers": [book]}],
                         "/events/one/odds": event}
            request.side_effect = collect_request
            result = mod.collect("test-key", now)
        self.assertEqual([call.args[0] for call in request.call_args_list], ["/events", "/odds", "/events/one/odds"])
        self.assertEqual(result["markets"], [])
        self.assertEqual([(row["market"], row["side"], row["line"]) for row in result["game_markets"]],
                         [("h2h", "Home", None), ("totals", "Over", 43.5)])

    def test_backup_publishes_fresh_fanduel_touchdown_candidates(self):
        now = datetime(2026, 11, 29, 17, tzinfo=timezone.utc)
        fresh = now.isoformat()
        board = {
            "id": "1", "away_team": "Away", "home_team": "Home",
            "commence_time": "2026-11-29T18:00:00Z",
            "bookmakers": [
                {"key": "draftkings", "markets": [{"key": mod.TD_MARKET, "last_update": fresh,
                   "outcomes": [{"name": "Other Book", "price": -500}]}]},
                {"key": "fanduel", "markets": [
                    {"key": mod.TD_MARKET, "suspended_at": fresh, "last_update": fresh,
                     "outcomes": [{"name": "Suspended", "price": -500}]},
                    {"key": mod.TD_MARKET, "last_update": fresh, "outcomes": [
                        {"name": "Third", "price": 150}, {"name": "First", "price": -220},
                        {"name": "Yes", "description": "Second", "price": 100},
                        {"name": "No", "description": "Different Side", "price": -500},
                        {"name": "Old", "price": -500, "last_seen_at": "2026-11-27T17:00:00Z"},
                        {"name": "Fourth", "price": 300},
                    ]},
                ]},
            ],
        }
        rows = mod.propline_td_rows([board], [], now)
        late = {**board, "id": "2", "commence_time": "2026-12-01T01:15:00Z"}
        week = [("away @ home", datetime(2026, 12, 1, 1, 15, tzinfo=timezone.utc))]
        weekly = mod.propline_td_rows([board, late], [], now, week)
        self.assertEqual(len(weekly), 4)
        self.assertTrue(all(row["commence_time"] == "2026-12-01T01:15:00+00:00" for row in weekly))
        self.assertEqual(mod.propline_td_rows([board], [], now, []), [])
        self.assertEqual([row["player"] for row in rows], ["First", "Second", "Third", "Fourth"])
        self.assertTrue(all(row["provider"] == "PropLine" and row["side"] == "Yes" for row in rows))
        self.assertEqual(mod.propline_td_rows([board], [rows[0]], now), [])

    def test_backup_works_after_primary_outage(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(mod, "OUTPUT", Path(tmp) / "odds.json"):
            with patch.dict(os.environ, {"ODDS_API_KEY": "primary-test", "PROPLINE_API_KEY": "backup-test"}):
                with patch.object(mod, "collect", side_effect=OSError("private error")):
                    with patch.object(mod, "collect_propline", return_value=[{"player": "Test Player"}]):
                        mod.main()
            body = json.loads((Path(tmp) / "odds.json").read_text())
            self.assertEqual(body["status"], "ok")
            self.assertEqual(body["markets"], [{"player": "Test Player"}])


if __name__ == "__main__":
    unittest.main()
