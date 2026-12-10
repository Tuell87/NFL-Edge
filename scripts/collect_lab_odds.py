"""Capture bounded multi-book boards using existing server-side quota controls."""
import argparse
from datetime import datetime, timezone
import json
import os
from pathlib import Path

from fetch_odds import collect, report_odds_error


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    boards = []
    now = datetime.now(timezone.utc)
    key = os.environ.get("ODDS_API_KEY", "").strip()
    status = "not_configured"
    coverage = {}
    if key:
        try:
            result = collect(key, now, lab_boards=boards)
            status = "ok" if boards else result["status"]
            coverage = {k: result[k] for k in ("events_checked", "events_failed", "coverage_note") if k in result}
        except (ValueError, OSError, TypeError, AttributeError) as error:
            report_odds_error("lab", error)
            status = "fetch_failed"
    with args.output.open("x") as handle:
        json.dump({"source": "The Odds API", "checked_at": datetime.now(timezone.utc).isoformat(),
                   "status": status, "boards": boards, **coverage}, handle, allow_nan=False)


if __name__ == "__main__":
    main()
