#!/usr/bin/env python3
"""Offline, season-frozen sack diagnostic. Conditional on reported defensive rows only."""
import argparse
import json
import math
import re
from collections import defaultdict, Counter
from datetime import datetime, timezone

def parse_sacks(value):
    # A half credit is a real observation, not a rounded whole sack.
    if not re.fullmatch(r"\d+(?:\.[05])?", str(value)):
        return None
    return float(value)

def pass_counts(stats):
    match = re.fullmatch(r"(\d+)/(\d+)", str(stats.get("C/ATT")))
    sacks = re.fullmatch(r"(\d+)-\d+", str(stats.get("SACKS")))
    if not match or not sacks or int(match[1]) > int(match[2]):
        return None
    sack = int(sacks[1])
    return int(match[2])+sack, sack

def prepare(rows):
    events = defaultdict(list)
    misses = Counter()
    for r in rows:
        if isinstance(r, dict) and r.get("event_id"):
            events[str(r["event_id"])].append(r)
    observations, exposures = [], []
    for event, group in events.items():
        try:
            times = {datetime.fromisoformat(r["game_date"].replace("Z","+00:00")) for r in group}
            if len(times)!=1 or any(t.tzinfo is None for t in times): raise ValueError()
            days = {t.astimezone(timezone.utc).date() for t in times}
            teams = {r["team"] for r in group}
            if len(days)!=1 or len(teams)!=2 or "" in teams:
                raise ValueError()
            day = next(iter(days))
        except (KeyError, ValueError, TypeError):
            misses["invalid_event"]+=1
            continue
        if day.month not in (9,10,11,12,1,2):
            misses["outside_september_february"]+=1
            continue
        season=day.year if day.month>=7 else day.year-1
        off, defenders = {}, {}
        for team in teams:
            pass_rows=[r for r in group if r["team"]==team and r.get("category")=="passing"]
            def_rows=[r for r in group if r["team"]==team and r.get("category")=="defensive"]
            val=[pass_counts(r["stats"]) if isinstance(r.get("stats"),dict) else None for r in pass_rows]
            defvals=[parse_sacks(r["stats"].get("SACKS")) if isinstance(r.get("stats"),dict) else None for r in def_rows]
            if not pass_rows or any(v is None for v in val) or len({r.get("player_id") for r in pass_rows})!=len(pass_rows):
                break
            if not def_rows or any(v is None for v in defvals) or len({r.get("player_id") for r in def_rows})!=len(def_rows):
                break
            if any(not r.get("player_id") for r in pass_rows+def_rows): break
            off[team]=(sum(v[0] for v in val),sum(v[1] for v in val))
            defenders[team]=list(zip(def_rows,defvals))
        if len(off)!=2 or len({r["player_id"] for group_ in defenders.values() for r,_ in group_}) != sum(len(g) for g in defenders.values()):
            misses["incomplete_or_malformed"]+=1
            continue
        # Both offense and defense must explicitly reconcile; do not impute missing participation or credits.
        if any(off[team][0]<=0 or abs(sum(v for _,v in defenders[next(iter(teams-{team}))])-off[team][1])>1e-9 for team in teams):
            misses["sack_credit_mismatch_or_no_dropbacks"]+=1
            continue
        for team in sorted(teams):
            opponent=next(iter(teams-{team}))
            exposures.append((season,event,team,*off[team]))
            for row, val in defenders[team]:
                observations.append((season,event,str(row["player_id"]),team,opponent,val))
    return observations, exposures, dict(misses)

def evaluate(rows):
    obs, exposures, misses=prepare(rows)
    results=[]
    seasons=sorted({o[0] for o in obs})
    for season in seasons[1:]:
        train=[o for o in obs if o[0]<season]
        test=[o for o in obs if o[0]==season]
        exposure=[e for e in exposures if e[0]<season]
        if not train or not test or not exposure: continue
        league=sum(e[4] for e in exposure)/sum(e[3] for e in exposure)
        opp=defaultdict(lambda:[0,0])
        for _,_,team,drops,sacks in exposure:
            opp[team][0]+=drops;opp[team][1]+=sacks
        for threshold in (.5,1,1.5):
            hits=sum(o[5]>=threshold for o in train)
            prior=(hits+1)/(len(train)+2)
            histories=defaultdict(lambda:[0,0])
            for o in train:
                histories[o[2]][0]+=1;histories[o[2]][1]+=o[5]>=threshold
            scores=[[],[]]; events=set(); half=0; positives=0
            for o in test:
                n,k=histories.get(o[2],(0,0))
                if n<5 or o[4] not in opp: continue
                drops,sacks=opp[o[4]]
                # Fixed shrinkage, not fitted to test seasons.
                factor=max(.5,min(2.,((sacks+300*league)/(drops+300))/league)) if league else 1.
                baseline=(k+5*prior)/(n+5)
                p=baseline*factor/(1-baseline+baseline*factor)
                y=int(o[5]>=threshold); positives+=y; half+=o[5]==.5
                events.add(o[1])
                for s,prob in zip(scores,(baseline,p)):
                    s.append(((prob-y)**2,-math.log(prob if y else 1-prob)))
            n=len(scores[0])
            metric=lambda s: {k:sum(v[i] for v in s)/n for i,k in enumerate(("brier","log_loss"))} if n else None
            results.append(dict(test_season=season,threshold_at_least=threshold,training_rows=len(train),
              training_events=len({o[1] for o in train}),test_rows=n,test_events=len(events),positive=positives,
              explicit_half_sack_rows=half,player_only=metric(scores[0]),opponent_adjusted=metric(scores[1])))
    return dict(status="research_only",prediction_ready=False,eligible_rows=len(obs),eligible_events=len({o[1] for o in obs}),
                exclusions=misses,seasons=seasons,results=results,
                limitations="Reported defensive-row sample only; absent rows never count as zero. No participation, position, snaps, injuries, pressures or sportsbook calibration; July–June seasons, September–February only, not certified regular season.")

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("history")
    p.add_argument("--output")
    args=p.parse_args()
    with open(args.history) as f: data=json.load(f)
    if data.get("status")!="ok": raise ValueError("History unavailable")
    r=evaluate(data["rows"]);r["history_checked_at"]=data.get("checked_at")
    formatted=json.dumps(r,indent=2)
    if args.output:
        with open(args.output,"w") as f:f.write(formatted+"\n")
    print(formatted)
if __name__=="__main__":main()
