"""Offline tests for experimental threshold replay; no provider access."""
from copy import deepcopy
from datetime import date
import importlib.util
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location(
    "extra_markets", Path(__file__).resolve().parents[1] / "scripts/evaluate_extra_markets_shadow.py"
)
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)


def row(event, day, player="p1", category="receiving", stats=None, team="team"):
    return {
        "event_id": event,
        "player_id": player,
        "category": category,
        "game_date": day + "T18:00:00Z",
        "team": team,
        "stats": {"REC": "4", "TGTS": "7"} if stats is None else stats,
    }


def document(rows):
    return {"status": "ok", "checked_at": "2026-12-25T23:00:00Z", "rows": rows}


def priors(player="p1", values=None):
    if values is None:
        values = [0, 1, 2, 5, 7]
    dates = ["2025-10-01", "2025-10-08", "2025-10-15", "2025-10-22", "2025-10-29"]
    return [row("train" + str(i), day, player, stats={"REC": value, "TGTS": 10})
            for i, (day, value) in enumerate(zip(dates, values))]


class ExtraMarketsTests(unittest.TestCase):
    def test_exact_count_parsing(self):
        for invalid in (None, "", "-", "DNP", True, False, 1.0, "1.5", "-1", "nan", "Infinity"):
            with self.subTest(invalid=invalid):
                self.assertIsNone(m.count(invalid))
        self.assertEqual(m.count(" 0 "), 0)
        self.assertEqual(m.count(3), 3)
        self.assertEqual(m.count("-2", signed=True), -2)
        self.assertEqual(m.pass_pair("23/36"), (23, 36))
        self.assertEqual(m.pass_pair("0/0"), (0, 0))
        for invalid in ("23/0", "9/2", "11", "11/", "0/1/2", "3/4.5", True, None):
            self.assertIsNone(m.pass_pair(invalid))

    def test_market_mapping_and_impossible_count_checks(self):
        passing = row("e", "2026-01-01", category="passing",
                      stats={"C/ATT": "23/36", "TD": "2", "INT": "1", "YDS": "255"})
        for market, expected in {
            "passing_yards": 255, "passing_touchdowns": 2, "interceptions_thrown": 1,
            "passing_attempts": 36, "passing_completions": 23,
        }.items():
            self.assertEqual(m.stat_value(passing, market), (expected, "observed"))
        passing["stats"]["INT"] = "14"
        self.assertEqual(m.stat_value(passing, "interceptions_thrown"), (None, "inconsistent_fields"))
        passing["stats"]["TD"] = "24"
        self.assertEqual(m.stat_value(passing, "passing_touchdowns"), (None, "inconsistent_fields"))
        receiving = row("e", "2026-01-01", stats={"REC": "6", "TGTS": "4"})
        self.assertEqual(m.stat_value(receiving, "receptions"), (None, "inconsistent_fields"))
        self.assertEqual(m.stat_value(receiving, "receiving_targets"), (None, "inconsistent_fields"))

    def test_no_missing_to_zero_and_no_td_category_conflation(self):
        rows = [
            row("e1", "2026-09-05", stats={"REC": 0, "TGTS": 2, "TD": 1}),
            row("e2", "2026-09-10", stats={"TGTS": 3, "TD": 2}),
            row("e3", "2026-09-15", stats={"REC": "-", "TGTS": 8}),
            row("e4", "2026-09-20", category="passing", stats={"C/ATT": "1/2", "TD": "0"}),
            row("e5", "2026-09-21", category="rushing", stats={"CAR": "4", "TD": "2"}),
        ]
        result = m.evaluate(document(rows))
        self.assertFalse(result["prediction_ready"])
        rec = result["markets"]["receptions"]
        self.assertEqual(rec["data_readiness"], {"invalid_field": 1, "missing_field": 1, "observed": 1})
        self.assertEqual(rec["valid_holdout_rows"], 1)
        self.assertEqual(result["markets"]["passing_touchdowns"]["valid_holdout_rows"], 1)
        self.assertEqual(result["markets"]["rushing_attempts"]["valid_holdout_rows"], 1)
        self.assertEqual(result["status"], "insufficient_data")

    def test_dedup_conflicts_and_wrong_dates(self):
        first = row("e1", "2026-07-01")
        second = row("e2", "2026-07-02")
        conflict = deepcopy(second)
        conflict["stats"]["REC"] = 7
        third = row("e3", "2026-07-03")
        mismatch = row("e3", "2026-07-04", player="p2")
        cross_team = row("e4", "2026-07-04", category="rushing", team="different", stats={"CAR": 1})
        rows = [first, deepcopy(first), second, conflict, third, mismatch,
                cross_team, row("e4", "2026-07-04"),
                row("future", "2026-12-31")]
        good, d = m.validated_rows(rows, m.timestamp(document([])["checked_at"]))
        self.assertEqual([x[0] for x in good], ["e1"])
        self.assertEqual(d["duplicate_rows"], 2)
        self.assertEqual(d["conflicting_duplicate_rows"], 1)
        self.assertEqual(d["excluded_ambiguous_keys"], 5)
        self.assertEqual(d["invalid_identity_or_date"], 1)

    def test_same_and_preceding_utc_day_outcomes_not_in_prior(self):
        rows = priors() + [
            row("embargo", "2026-09-02", stats={"REC": 100, "TGTS": 100}),
            row("hold1", "2026-09-03", stats={"REC": 2, "TGTS": 10}),
            row("hold2", "2026-09-04", stats={"REC": 6, "TGTS": 10}),
        ]
        first = m.evaluate(document(rows), date(2026, 9, 3))["markets"]["receptions"]
        self.assertEqual(first["frozen_pre_holdout_population_rows"], 5)
        self.assertEqual(first["evaluated_player_games"], 2)
        # Evaluate only Sep 3: Sep 2 is out of the frozen pool AND out
        # of that player's prior; 3 of the five old games exceed 1.5.
        before_next_day = m.evaluate(document(rows[:-1]), date(2026, 9, 3))["markets"]["receptions"]
        self.assertEqual(before_next_day["metrics"][0]["baseline"]["mean_probability"], round(5 / 9, 6))
        # Changing Sep 3 (outcome only) cannot affect either prediction:
        # Sep 4 excludes Sep 3; Sep 3 naturally excludes itself.
        changed = deepcopy(rows)
        changed[-2]["stats"]["REC"] = 100
        changed[-2]["stats"]["TGTS"] = 100
        second = m.evaluate(document(changed), date(2026, 9, 3))["markets"]["receptions"]
        for a, b in zip(first["metrics"], second["metrics"]):
            self.assertEqual(a["frozen_population_probability"], b["frozen_population_probability"])
            self.assertEqual(a["baseline"]["mean_probability"], b["baseline"]["mean_probability"])
            self.assertEqual(a["candidate"]["mean_probability"], b["candidate"]["mean_probability"])
        self.assertNotEqual(first["metrics"][1]["observed_over_rate"], second["metrics"][1]["observed_over_rate"])

    def test_same_day_other_player_never_changes_pool(self):
        rows = priors() + [row("h1", "2026-09-04", stats={"REC": 2, "TGTS": 10})]
        first = m.evaluate(document(rows))["markets"]["receptions"]["metrics"]
        rows.append(row("h1", "2026-09-04", player="p2", stats={"REC": 50, "TGTS": 50}))
        second = m.evaluate(document(rows))["markets"]["receptions"]["metrics"]
        self.assertEqual(first, second)
        self.assertEqual(second[0]["observations"], 1)

    def test_rolling_preceding_eligible_game_enters_later_prior(self):
        rows = priors() + [
            row("h1", "2026-09-04", stats={"REC": 0, "TGTS": 5}),
            row("h2", "2026-09-08", stats={"REC": 3, "TGTS": 6}),
        ]
        first = m.evaluate(document(rows))["markets"]["receptions"]["metrics"][0]
        changed = deepcopy(rows)
        changed[-2]["stats"]["REC"] = 5
        second = m.evaluate(document(changed))["markets"]["receptions"]["metrics"][0]
        self.assertGreater(second["candidate"]["mean_probability"], first["candidate"]["mean_probability"])
        self.assertEqual(second["frozen_population_probability"], first["frozen_population_probability"])

    def test_paired_metrics_and_calibration_counts(self):
        result = m.evaluate(document(priors() + [row("h1", "2026-09-05", stats={"REC": 4, "TGTS": 8})]))
        market = result["markets"]["receptions"]
        self.assertEqual(result["status"], "ok")
        self.assertTrue(result["research_only"])
        self.assertFalse(result["prediction_ready"])
        self.assertEqual(market["evaluated_player_games"], 1)
        self.assertEqual(market["evaluated_events"], 1)
        self.assertEqual(market["evaluated_players"], 1)
        for metric in market["metrics"]:
            self.assertEqual(metric["observations"], 1)
            self.assertEqual(metric["evidence_status"], "insufficient_holdout_evidence")
            self.assertEqual(sum(b["observations"] for b in metric["baseline_calibration"]), 1)
            self.assertEqual(sum(b["observations"] for b in metric["candidate_calibration"]), 1)
            self.assertGreater(metric["baseline"]["log_loss"], 0)
            self.assertGreater(metric["candidate"]["log_loss"], 0)
            self.assertEqual(metric["baseline_minus_candidate_brier"],
                             round(metric["baseline"]["brier"] - metric["candidate"]["brier"], 6))

    def test_preseason_calendar_rows_excluded_without_guessing_game_type(self):
        base = priors() + [row("h1", "2026-09-05")]
        first = m.evaluate(document(base))
        base.append(row("august", "2026-08-15", stats={"REC": 25, "TGTS": 25}))
        second = m.evaluate(document(base))
        self.assertEqual(first["markets"], second["markets"])
        self.assertEqual(second["row_diagnostics"]["excluded_calendar_rows"], 1)

    def test_same_day_player_outcome_cannot_enter_prior(self):
        base = priors() + [
            row("h1", "2026-09-05", stats={"REC": 0, "TGTS": 5}),
            row("h2", "2026-09-05", stats={"REC": 3, "TGTS": 6}),
        ]
        first = m.evaluate(document(base))["markets"]["receptions"]
        base[-2]["stats"]["REC"] = 5
        second = m.evaluate(document(base))["markets"]["receptions"]
        for x, y in zip(first["metrics"], second["metrics"]):
            self.assertEqual(x["baseline"]["mean_probability"], y["baseline"]["mean_probability"])
            self.assertEqual(x["candidate"]["mean_probability"], y["candidate"]["mean_probability"])

    def test_unavailable_and_no_pool_are_fail_closed(self):
        for invalid in (None, {}, {"status": "ok", "rows": []},
                        {"status": "failed", "rows": [], "checked_at": "2026-12-01T00:00Z"}):
            result = m.evaluate(invalid)
            self.assertEqual(result["status"], "unavailable")
            self.assertFalse(result["prediction_ready"])
            self.assertFalse(result["markets"])
        rows = [row("h" + str(i), f"2026-09-{i:02d}") for i in range(1, 14)]
        result = m.evaluate(document(rows))
        rec = result["markets"]["receptions"]
        self.assertEqual(result["status"], "insufficient_data")
        self.assertEqual(rec["evaluated_player_games"], 0)
        self.assertEqual(rec["excluded_holdout_rows"]["no_pre_holdout_pool"], 13)
        self.assertIsNone(rec["metrics"][0]["candidate"]["brier"])


if __name__ == "__main__":
    unittest.main()
