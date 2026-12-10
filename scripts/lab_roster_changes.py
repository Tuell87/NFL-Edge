"""Compare successful dated ESPN roster listings by player ID and team."""
import argparse
from collections import defaultdict
import json
from pathlib import Path

from fetch_odds import timestamp


def listings(feed):
    if feed.get("status") != "ok":
        return {}
    return {row["team"]: {str(a["player_id"]) for a in row["athletes"] if a.get("player_id")}
            for row in feed["teams"] if row.get("status") == "listed" and row.get("athletes")}


def changes(before, after):
    old_time, new_time = timestamp(before.get("checked_at")), timestamp(after.get("checked_at"))
    if not old_time or not new_time or old_time >= new_time:
        raise ValueError("Two chronologically distinct roster snapshots are required")
    old, new = listings(before), listings(after)
    covered = sorted(old.keys() & new.keys())
    observed = defaultdict(lambda: {"added_to": [], "removed_from": []})
    for team in covered:
        for pid in new[team] - old[team]:
            observed[pid]["added_to"].append(team)
        for pid in old[team] - new[team]:
            observed[pid]["removed_from"].append(team)
    return {"previous_at": old_time.isoformat(), "checked_at": new_time.isoformat(),
            "covered_teams": covered, "source": "ESPN roster listings",
            "changes": [{"player_id": pid, **value} for pid, value in sorted(observed.items())]}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("before", type=Path)
    parser.add_argument("after", type=Path)
    args = parser.parse_args()
    print(json.dumps(changes(json.loads(args.before.read_text()), json.loads(args.after.read_text())), indent=2))


if __name__ == "__main__":
    main()
