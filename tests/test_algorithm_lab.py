from datetime import datetime, timezone
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

with patch.object(sys, "path", [str(Path("scripts").resolve()), *sys.path]):
    from lab_markets import published_snapshot
    from lab_opportunities import summarize
    from lab_news import digest, official_posts
    from lab_roster_changes import changes
    from score_shadow import score
    from algorithm_lab import build
    from evaluate_lab import evaluate
    from lab_markets import compare, quotes

NOW = datetime(2026, 12, 10, tzinfo=timezone.utc)
CHECKED = NOW.isoformat()
START = "2026-12-11T01:00:00Z"


def market_board():
    def market(key, over, under):
        outcomes = [{"name": side, "description": "Player One", "price": p, "point": 49.5}
                    for side, p in (("Over", over), ("Under", under))]
        return {"key": key, "markets": [{"key": "player_rush_yds", "last_update": CHECKED,
                                         "outcomes": outcomes}]}
    return {"away_team": "A", "home_team": "B", "commence_time": START,
            "bookmakers": [market("fanduel", -110, -110), market("draftkings", 120, -130)]}


def inputs():
    feed = {"status": "ok", "checked_at": CHECKED}
    history = [{ "event_id": "past-" + str(day), "game_date": f"2026-12-{day:02}T12:00:00Z",
                 "player_id": "42", "game": "A at B", "team": "A", "category": "rushing",
                 "stats": {"TD": 1, "CAR": 7, "YDS": 51}} for day in range(1, 7)]
    return [{**feed, "rows": history},
            {**feed, "games": [{"id": "1", "start": START, "state": "pre",
                                "away": {"name": "A"}, "home": {"name": "B"}}]},
            {**feed, "teams": [{"team": "A", "status": "listed",
                                "athletes": [{"player_id": "42", "player": "Player One"}]},
                               {"team": "B", "status": "listed", "athletes": []}]},
            {**feed, "boards": [market_board()]}]


class AlgorithmLabTests(unittest.TestCase):
    def test_same_probabilities_without_odds_and_fair_price_comparison(self):
        feeds = inputs()
        rows = build(*feeds, NOW)["forecasts"]
        plain = build(*feeds[:3], {}, NOW)["forecasts"]
        self.assertEqual([r["probability"] for r in rows], [r["probability"] for r in plain])
        td = next(r for r in rows if r["line"] is None)
        self.assertEqual(td["probability"], 7/8)
        over = next(r for r in rows if r["line"] == 49.5)
        self.assertEqual(over["quoted_books"], 2)
        self.assertEqual(over["offers"][0]["book"], "draftkings")
        self.assertAlmostEqual(over["offers"][0]["ev_per_unit"], 0.8 * 2.2 - 1)
        self.assertAlmostEqual(over["offers"][1]["fair_probability"], 0.5)

    def test_late_snapshots_events_conflicts_and_injuries(self):
        feeds = inputs()
        original = build(*feeds, NOW)["forecasts"]
        feeds[0]["rows"].append({**feeds[0]["rows"][0], "event_id": "future", "game_date": START})
        self.assertEqual(original, build(*feeds, NOW)["forecasts"])
        injury = {"checked_at": CHECKED, "games": {"1": {"start": START, "players": {
            "player one": {"injury": "OUT"}}}}}
        self.assertFalse(build(*feeds, NOW, td_context=injury)["forecasts"])
        feeds[2]["checked_at"] = START
        self.assertFalse(build(*feeds, NOW)["forecasts"])

    def test_one_sided_and_conflicting_books(self):
        board = market_board()
        outcomes = board["bookmakers"][0]["markets"][0]["outcomes"]
        outcomes.pop()
        outcomes.append({**outcomes[0], "price": -120})
        board["bookmakers"][1]["markets"][0]["outcomes"].pop()
        result = compare(next(iter(quotes([board], NOW).values())), "player_rush_yds", 0.5)
        self.assertEqual(result["quoted_books"], 1)
        self.assertIsNone(result["consensus_fair"])
        self.assertIsNone(result["offers"][0]["fair_probability"])

    def test_walk_forward_scores_before_adding_target_and_excludes_conflict(self):
        rows = [{"season": "2025", "season_type": "REG", "position": "RB", "week": w,
                 "game_id": str(w), "player_id": "42", "rushing_yards": 0,
                 "receiving_yards": ""} for w in range(1, 14)]
        rows[-1]["rushing_yards"] = 100
        metric = next(m for m in evaluate(rows+rows, 2025)["metrics"]
                      if m["engine"] == "v2" and m["line"] == 49.5)
        self.assertEqual(metric["observations"], 1)
        self.assertAlmostEqual(metric["brier"], (1 - 2/12)**2)
        self.assertFalse(evaluate(rows + [{**rows[-1], "rushing_yards": 0}], 2025)["metrics"])

    def test_later_settlement_matches_event_player_market_and_time(self):
        report = build(*inputs(), NOW)
        history = inputs()[0]
        history["checked_at"] = "2026-12-12T01:00:00Z"
        history["rows"].append({**history["rows"][0], "game_date": START, "event_id": "1"})
        result = score(report, history)
        self.assertEqual(result["yardage_scored"], 4)
        self.assertEqual(result["yardage_unsettled"], 0)
        history["rows"][-1]["game_date"] = CHECKED
        self.assertEqual(score(report, history)["yardage_scored"], 0)

    def test_news_syndication_and_review_flags(self):
        item = """<item><title>Sources say player may return</title>
            <link>https://www.espn.com/nfl/story/_/id/123/name?tracking=1</link>
            <pubDate>Wed, 09 Dec 2026 20:00:00 GMT</pubDate></item>"""
        feed = "<rss><channel>" + item + item.replace("tracking=1", "x=2") + "</channel></rss>"
        rows = digest(feed, NOW)
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["review_status"], "unconfirmed_wording")

    def test_published_prices_preserve_one_sided_quotes(self):
        row = {"event": "A @ B", "commence_time": START, "market": "player_anytime_td",
               "bookmaker_updated": CHECKED, "player": "Player One", "odds": 150, "side": "Yes"}
        feed = published_snapshot({"status": "ok", "updated_at": CHECKED, "markets": [row]})
        td = next(r for r in build(*inputs()[:3], feed, NOW)["forecasts"] if r["line"] is None)
        self.assertEqual(td["offers"][0]["odds"], 150)
        self.assertIsNone(td["consensus_fair"])

    def test_opportunities_are_week_bounded_and_id_scoped(self):
        play = {"season": "2025", "week": "1", "season_type": "REG", "game_id": "g", "play_id": "1",
                "play_type": "pass", "qb_kneel": "0", "qb_spike": "0", "posteam": "A", "defteam": "B",
                "home_team": "A", "away_team": "B", "home_coach": "Coach", "receiver_player_id": "gsis",
                "yardline_100": "20"}
        snap = {"season": "2025", "week": "1", "game_id": "g", "game_type": "REG", "team": "A",
                "pfr_player_id": "pfr", "offense_snaps": "5"}
        result = summarize([play, play, {**play, "week": "3", "play_id": "2"}],
                           [snap, {**snap, "offense_snaps": "6"}], 2025, 2)
        self.assertEqual(result["red_zone_opportunities"][0]["targets"], 1)
        self.assertEqual(result["coverage"], {"eligible_plays": 1, "snap_player_games": 0})

    def test_roster_changes_skip_missing_teams(self):
        before = inputs()[2]
        after = {**before, "checked_at": START, "teams": [{"team": "A", "status": "listed",
                 "athletes": [{"player_id": "99"}]}, {"team": "B", "status": "fetch_failed"}]}
        result = changes(before, after)
        self.assertEqual(result["covered_teams"], ["A"])
        self.assertEqual(result["changes"][0]["removed_from"], ["A"])

    def test_social_source_requires_original_domain_authenticated_post(self):
        post = {"author": {"handle": "nfl.com", "did": "did:plc:abc"},
                "uri": "at://did:plc:abc/app.bsky.feed.post/example", "indexedAt": CHECKED,
                "record": {"$type": "app.bsky.feed.post", "text": "Roster update", "createdAt": CHECKED}}
        rows = official_posts({"feed": [{"post": post}, {"post": post}, {"post": post, "reason": "repost"}]},
                              "nfl.com", NOW)
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["provenance_score"], 3)
        self.assertFalse(official_posts({"feed": [{"post": post}]}, "other.nfl.com", NOW))
        with self.assertRaises(ValueError):
            official_posts({}, "nfl.com.example.org", NOW)

    def test_calibration_uses_only_earlier_season_and_preserves_pairing(self):
        rows = [{"season": "2025", "season_type": "REG", "position": "RB", "week": w,
                 "game_id": str(w), "player_id": "42", "rushing_yards": 0,
                 "receiving_yards": ""} for w in range(1, 14)]
        with self.assertRaises(ValueError):
            evaluate(rows, 2025, rows)
        result = evaluate(rows, 2025, [{**r, "season": "2024"} for r in rows])
        self.assertEqual(result["calibration_season"], 2024)
        models = {m["engine"]: m for m in result["metrics"] if m["line"] == 49.5}
        self.assertAlmostEqual(models["v2_calibrated"]["brier"], (20 * (2/12) / 21)**2)
        self.assertEqual(models["existing"]["observations"], models["v2_calibrated"]["observations"])
