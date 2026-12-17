from pathlib import Path
import sys
import unittest
from urllib.parse import parse_qs, urlsplit

sys.path.insert(0, str(Path("scripts").resolve()))
from fetch_game_box_scores import collect as collect_boxes, touchdown_scorers
from fetch_players import collect as collect_players, extract
from datetime import datetime, timezone

NOW = datetime(2026, 12, 16, tzinfo=timezone.utc)
DATE = "2026-12-15T00:00:00Z"

def game(key):
    return {"id": key, "start": DATE, "home": {"name": "Home"}, "away": {"name": "Away"}, "state": "post"}

def stats(header_id):
    return {"header": {"id": header_id}, "scoringPlays": [], "boxscore": {"players": [
        {"team": {"displayName": "Home"}, "statistics": [
            {"name": "rushing", "labels": ["YDS"], "athletes": [
                {"athlete": {"displayName": "Player", "id": "42"}, "stats": ["30"]}
            ]}
        ]}
    ]}}

class SummaryIdentityTests(unittest.TestCase):
    def test_extract_rejects_wrong_explicit_header(self):
        with self.assertRaisesRegex(ValueError, "identity"):
            extract({"id": "100"}, stats("999"))
        self.assertEqual(extract({"id": "100"}, stats(100))[0]["event_id"], "100")

    def test_recent_player_collection_does_not_relabel_foreign_stats(self):
        event = {"id": "100", "date": DATE, "status": {"type": {"state": "post"}}}
        result = collect_players({"events": [event]}, lambda _: stats("999"), NOW)
        self.assertEqual(result["players"], [])
        self.assertEqual(result["summary_failures_or_empty"], 1)

    def test_bad_game_isolated_and_reported(self):
        responses = {"100": ["wrong JSON type"], "101": stats("999"), "102": stats("102"),
                     "103": {"header": {"id": "103"}, "boxscore": {"players": ["malformed"]}}}
        def fetch(url):
            return responses[parse_qs(urlsplit(url).query)["event"][0]]
        result = collect_boxes({"games": [game(i) for i in responses] + [None, "bad schedule row"]}, fetch)
        self.assertEqual(list(result["games"]), ["102"])
        self.assertEqual((result["games_checked"], result["games_unavailable"]), (4, 3))

    def test_malformed_scoring_list_is_not_zero_touchdowns(self):
        self.assertEqual(touchdown_scorers({"scoringPlays": []}), [])
        self.assertIsNone(touchdown_scorers({"scoringPlays": [None]}))
