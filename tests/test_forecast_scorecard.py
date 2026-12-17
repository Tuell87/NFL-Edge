import sys
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from forecast_scorecard import capture, settle

NOW = datetime(2026, 12, 16, 12, tzinfo=timezone.utc)
START = NOW + timedelta(minutes=30)
MARKET = "player_rush_yds"

def schedule(now=NOW, status="Scheduled", state="pre", start=START):
    return dict(checked_at=now.isoformat(), status="ok", games=[
        dict(id="1",start=start.isoformat(),status=status,state=state,away={"name":"A"},home={"name":"B"})])

def history_row(eid, when, yards, category="rushing"):
    return dict(event_id=eid,player_id="7",game_date=when.isoformat(),category=category,team="A",
                stats={"YDS":str(yards)})

def source(now=NOW, rows=None):
    return dict(checked_at=now.isoformat(),status="ok",rows=rows or [])

def inputs():
    history = source(rows=[history_row(str(i+2),NOW-timedelta(days=i+1),30) for i in range(5)])
    roster = dict(checked_at=NOW.isoformat(),status="ok",teams=[
        dict(status="listed",team="A",athletes=[dict(player_id="7",player="Probe")]),
        dict(status="listed",team="B",athletes=[])])
    quote = dict(commence_time=START.isoformat(),bookmaker_updated=NOW.isoformat(),
        line=31.5,odds=-110,market=MARKET,side="Over",event="A @ B",player="Probe")
    odds = dict(updated_at=NOW.isoformat(),status="ok",markets=[quote])
    return schedule(),history,roster,odds

class ScorecardTests(unittest.TestCase):
    def report(self):
        return capture(*inputs(),NOW,30)
    def settled(self, report, rows, status="Final", start=START):
        after = START + timedelta(hours=4)
        return settle(report,schedule(after,status,"post",start),source(after,rows))
    def test_capture_exact_and_zero_settlement(self):
        out = self.settled(self.report(),[history_row("1",START,0)])
        self.assertEqual(out["counts"],dict(issued=5,priced=1,exact_matched=5,
            priced_exact_matched=1,settled=5,priced_settled=1))
        self.assertTrue(any(x["scope"]=="priced_thresholds" for x in out["metrics"]))
    def test_not_in_window_and_stale(self):
        self.assertEqual(capture(*inputs(),NOW,90)["forecasts"],[])
        g,h,r,o=inputs()
        h["checked_at"]=(NOW-timedelta(days=2)).isoformat()
        with self.assertRaises(ValueError):
            capture(g,h,r,o,NOW,30)
    def test_stale_quote_does_not_create_threshold(self):
        g,h,r,o=inputs()
        o["markets"][0]["bookmaker_updated"]=(NOW-timedelta(hours=2)).isoformat()
        self.assertEqual(len(capture(g,h,r,o,NOW,30)["forecasts"]),4)
    def test_conflicting_quotes_unpriced(self):
        g,h,r,o=inputs()
        o["markets"].append(dict(o["markets"][0],odds=-120))
        out = capture(g,h,r,o,NOW,30)
        self.assertEqual(out["capture_reasons"]["conflicting_quote"],1)
        self.assertFalse(any(x["quote"] for x in out["forecasts"]))
    def test_zero_distinct_from_absent(self):
        for rows, reason in [([], "participation_unverified"),
                             ([history_row("1",START,12,"receiving")], "target_stat_absent")]:
            out=self.settled(self.report(),rows)
            self.assertEqual(out["counts"]["settled"],0)
            self.assertEqual(out["unsettled_reasons"],{reason:5})
    def test_nonfinal_and_changed_kickoff(self):
        for status,start,reason in [("Canceled",START,"final_unverified"),
            ("Final",START+timedelta(minutes=5),"kickoff_changed")]:
            out=self.settled(self.report(),[history_row("1",START,12)],status,start)
            self.assertEqual(out["unsettled_reasons"],{reason:5})
    def test_duplicate_and_conflict(self):
        report = self.report()
        facts = [history_row("1",START,12),history_row("1",START,16)]
        self.assertEqual(self.settled(report,facts)["unsettled_reasons"],{"conflicting_stat":5})
        report["forecasts"].append(report["forecasts"][0])
        with self.assertRaises(ValueError):
            self.settled(report,facts)
    def test_bad_issue_time(self):
        report = self.report()
        report["issued_at"] = START.isoformat()
        out = self.settled(report,[history_row("1",START,28)])
        self.assertEqual(out["unsettled_reasons"],{"not_prekickoff":5})
    def test_td_rejected(self):
        report=self.report()
        report["forecasts"]=[dict(report["forecasts"][0],market="player_anytime_td",line=None)]
        self.assertEqual(self.settled(report,[])["unsettled_reasons"],{"unsupported_market":1})

class ProvenanceTests(unittest.TestCase):
    def test_pinned_manifest_and_wrong_digest_release_or_attempt(self):
        import hashlib
        import json
        from tempfile import TemporaryDirectory

        from forecast_scorecard import manifest_provenance, read

        with TemporaryDirectory() as temp:
            folder = Path(temp)
            games = folder / "games.json"
            games.write_bytes(b'{"games":[]}\n')
            _, digest = read(games)
            manifest = dict(release_sha="a"*40, run_id="12345", run_attempt="2",
                            generated_at=NOW.isoformat(), files={"data/games.json":digest})
            before, after = folder / "release_manifest.json", folder / "end_manifest.json"

            def pin():
                raw = json.dumps(manifest).encode()
                before.write_bytes(raw)
                after.write_bytes(raw)
                return hashlib.sha256(raw).hexdigest()

            fingerprint = pin()
            hashes = dict(games=digest)
            got = manifest_provenance(folder, hashes, "a"*40)
            self.assertEqual(got["manifest_sha256"], fingerprint)
            self.assertEqual(got["run_id"], "12345")
            self.assertEqual(got["run_attempt"], "2")
            with self.assertRaisesRegex(ValueError, "Invalid published release"):
                manifest_provenance(folder, hashes, "b"*40)
            with self.assertRaisesRegex(ValueError, "digest mismatch"):
                manifest_provenance(folder, {"games":"c"*64}, "a"*40)
            after.write_bytes(after.read_bytes() + b"\n")
            with self.assertRaisesRegex(ValueError, "manifest changed"):
                manifest_provenance(folder, hashes, "a"*40)
            manifest["run_attempt"] = "0"
            pin()
            with self.assertRaisesRegex(ValueError, "Invalid published release"):
                manifest_provenance(folder, hashes, "a"*40)
