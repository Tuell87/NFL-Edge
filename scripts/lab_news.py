"""Collect a bounded ESPN NFL newsroom digest for human-reviewed context."""
import argparse
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
import json
from pathlib import Path
import re
from urllib.parse import urlsplit, urlunsplit
from urllib.request import Request, urlopen
import xml.etree.ElementTree as ET

FEED = "https://www.espn.com/espn/rss/nfl/news"
REVIEW = re.compile(r"\b(rumou?rs?|report(?:edly)?|sources?|may|might|could|expected)\b", re.I)


def digest(data, now):
    items = {}
    for item in ET.fromstring(data).findall("./channel/item"):
        title = " ".join((item.findtext("title") or "").split())
        url = urlsplit(item.findtext("link") or "")
        if not title or url.scheme != "https" or url.netloc not in {"www.espn.com", "www.espn.in", "www.espn.co.uk"}:
            continue
        try:
            published = parsedate_to_datetime(item.findtext("pubDate") or "")
        except (TypeError, ValueError, OverflowError):
            continue
        if not published.tzinfo or not now - timedelta(days=7) <= published <= now:
            continue
        canonical = urlunsplit((url.scheme, url.netloc, url.path.rstrip("/"), "", ""))
        article_id = re.search(r"/id/(\d+)(?:/|$)", url.path)
        key = article_id[1] if article_id else canonical
        row = {"title": title, "url": canonical, "published_at": published.isoformat(),
               "source": "ESPN NFL newsroom", "source_tier": "editorial",
               "review_status": "unconfirmed_wording" if REVIEW.search(title) else "unreviewed"}
        if key not in items or published > items[key][0]:
            items[key] = (published, row)
    return [row for _, row in sorted(items.values(), key=lambda entry: entry[0], reverse=True)]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    now = datetime.now(timezone.utc)
    rows = []
    try:
        with urlopen(Request(FEED, headers={"User-Agent": "NFL-Edge/Algorithm-Lab"}), timeout=15) as response:
            payload = response.read(1_000_001)
        if len(payload) > 1_000_000:
            raise ValueError("Feed exceeds size limit")
        rows = digest(payload, now)
        status = "ok" if rows else "no_recent_reports"
    except (OSError, ValueError, ET.ParseError):
        status = "unavailable"
    with args.output.open("x") as handle:
        json.dump({"status": status, "checked_at": now.isoformat(), "source_url": FEED,
                   "items": rows}, handle)


if __name__ == "__main__":
    main()
