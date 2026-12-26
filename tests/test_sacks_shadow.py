import unittest
from scripts.evaluate_sacks_shadow import prepare, parse_sacks, pass_counts, evaluate

def fixture(event,date):
    def row(team,player,category,stats):
        return dict(event_id=event,game_date=date,team=team,player_id=player,category=category,stats=stats)
    return [row("A","11","passing",{"C/ATT":"10/20","SACKS":"1-8"}),
            row("B","22","passing",{"C/ATT":"2/10","SACKS":"0-0"}),
            row("B","33","defensive",{"SACKS":"0.5"}),
            row("B","34","defensive",{"SACKS":"0.5"}),
            row("A","44","defensive",{"SACKS":"0"})]
class SacksShadowTests(unittest.TestCase):
    def test_half_credits_and_exposure(self):
        obs, expo, misses=prepare(fixture("1","2025-09-01T01:00Z"))
        self.assertEqual(sorted(o[5] for o in obs), [0,.5,.5])
        self.assertEqual(sorted((e[3],e[4]) for e in expo), [(10,0),(21,1)])
        self.assertFalse(misses)
    def test_missing_or_conflicting_data_no_zero(self):
        f=fixture("1","2025-09-01T01:00Z")
        for bad in (f[:-2]+f[-1:], f+f[-1:], f[:-1]+[dict(f[-1],stats={})]):
            self.assertFalse(prepare(bad)[0])
    def test_unknown_and_malformed(self):
        self.assertIsNone(parse_sacks("0.2"))
        self.assertIsNone(parse_sacks("-"))
        self.assertIsNone(pass_counts({"C/ATT":"3/2","SACKS":"0-0"}))
        self.assertFalse(prepare(fixture("1","2025-08-01T01:00Z"))[0])
        self.assertFalse(prepare(fixture("1","2025-09-01T01:00"))[0])
    def test_season_freeze(self):
        train=sum((fixture(str(i),f"2024-09-0{i}T01:00Z") for i in range(1,6)),[])
        test=fixture("next","2025-09-01T01:00Z")
        scored=evaluate(train+test)
        self.assertFalse(scored["prediction_ready"])
        self.assertEqual(scored["results"][0]["training_events"],5)
        self.assertEqual(scored["results"][0]["test_events"],1)
        self.assertEqual(scored["results"][0]["positive"],2)
