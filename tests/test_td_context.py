from datetime import datetime, timezone
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

with patch.object(sys, "path", [str(Path("scripts").resolve()), *sys.path]):
    import build_td_context as td


class TdContextTests(unittest.TestCase):
    def test_combines_rushing_and_receiving_and_ignores_passing_touchdowns(self):
        now = datetime(2026, 11, 30, tzinfo=timezone.utc)
        rows = []
        for day in (10, 15, 20):
            for category, stats in [
                ("rushing", {"CAR": "8", "TD": "1" if day == 10 else "0"}),
                ("receiving", {"TGTS": "4", "TD": "1" if day == 10 else "0"}),
                ("passing", {"TD": "3"}),
            ]:
                rows.append({"event_id": str(day), "player_id": "42", "game": "Away at Home",
                             "team": "Away", "game_date": f"2026-11-{day}T20:00:00Z",
                             "category": category, "stats": stats})
        players, scoring = td.recent_games({"rows": rows + rows}, now)
        result = td.player_context(players["42"], "Away", "Home", scoring)
        self.assertEqual(result, {"games": 3, "scored": 1, "opportunities": 12})

    def test_status_from_previous_game_is_not_assumed_to_apply_to_next_kickoff(self):
        now = datetime(2026, 11, 30, tzinfo=timezone.utc)
        game = {"home": {"name": "Home"}, "away": {"name": "Away"}, "start": "2026-12-06T21:00:00Z"}

        def player(player_id, return_date):
            return {"athlete": {"id": player_id}, "date": "2026-11-29T18:00:00Z",
                    "details": {"fantasyStatus": {"description": "OUT"}, "returnDate": return_date}}

        summary = {"injuries": [{"team": {"displayName": "Home"}, "injuries": [
            player("1", "2026-12-06"), player("2", "2026-12-13")
        ]}]}
        self.assertEqual(td.summary_context(summary, game, now)[0],
                         {("Home", "1"): "REPORTED INJURED", ("Home", "2"): "OUT"})
