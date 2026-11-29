import importlib.util
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

with patch.object(sys, "path", [str(Path("scripts").resolve()), *sys.path]):
    spec = importlib.util.spec_from_file_location("game_box_scores", "scripts/fetch_game_box_scores.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)


class TouchdownScorersTests(unittest.TestCase):
    def test_counts_rushing_receiving_and_return_scorers(self):
        def play(play_id, text, team, kind="touchdown"):
            return {"id": play_id, "text": text, "team": {"abbreviation": team},
                    "scoringType": {"name": kind}}

        run = play("1", "Sam Runner 2 Yd Rush (Pat Kicker Kick)", "DET")
        rows = mod.touchdown_scorers({"scoringPlays": [
            run, run,
            play("2", "Sam Runner 45 Yd pass from Joe Quarterback (Pat Kicker Kick)", "DET"),
            play("3", "C.J. Returner 60 Yd Interception Return (Pat Kicker Kick)", "CHI"),
            play("4", "Alex Defender Fumble Recovery in End Zone (Pat Kicker Kick)", "CHI"),
            play("5", "Pat Kicker 40 Yd Field Goal", "DET", "field-goal"),
        ]})
        self.assertEqual([(row["player"], row["team"], row["touchdowns"]) for row in rows],
                         [("Sam Runner", "DET", 2), ("C.J. Returner", "CHI", 1), ("Alex Defender", "CHI", 1)])

    def test_missing_scoring_feed_differs_from_no_touchdowns(self):
        self.assertIsNone(mod.touchdown_scorers({}))
        self.assertEqual(mod.touchdown_scorers({"scoringPlays": []}), [])
