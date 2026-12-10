"""Collect a bounded ESPN NFL newsroom digest for human-reviewed context."""
import argparse
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
import json
from pathlib import Path
import re
from time import sleep
from urllib.error import HTTPError
from urllib.parse import urlencode, urlsplit, urlunsplit

from fetch_odds import timestamp
from urllib.request import Request, urlopen
import xml.etree.ElementTree as ET

FEED = "https://www.espn.com/espn/rss/nfl/news"
SOCIAL_API = "https://public.api.bsky.app/xrpc/app.bsky.feed.getAuthorFeed"
# DNS-backed handles under the league domain establish organizational provenance.
# The score is ordinal provenance only: 3 first-party, 2 named newsroom, 0 unknown.
def league_handle(handle):
    return bool(re.fullmatch(r"(?:[a-z0-9-]+\.)*nfl\.com", handle))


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
               "source": "ESPN NFL newsroom", "source_tier": "editorial", "provenance_score": 2,
               "review_status": "unconfirmed_wording" if REVIEW.search(title) else "unreviewed"}
        if key not in items or published > items[key][0]:
            items[key] = (published, row)
    return [row for _, row in sorted(items.values(), key=lambda entry: entry[0], reverse=True)]


def official_posts(payload, handle, now):
    if not league_handle(handle):
        raise ValueError("An nfl.com domain handle is required")
    items = {}
    for entry in payload.get("feed", []):
        post = entry.get("post") or {}
        author, record = post.get("author") or {}, post.get("record") or {}
        did, uri = author.get("did", ""), post.get("uri", "")
        if (entry.get("reason") or record.get("reply") or author.get("handle") != handle
                or not did.startswith("did:") or record.get("$type") != "app.bsky.feed.post"
                or not uri.startswith(f"at://{did}/app.bsky.feed.post/")):
            continue
        published, indexed = timestamp(record.get("createdAt")), timestamp(post.get("indexedAt"))
        content = record.get("text")
        if (not published or not indexed or not now - timedelta(days=7) <= published <= now
                or indexed > now or not isinstance(content, str) or not content.strip()):
            continue
        items[uri] = {"id": uri, "url": f"https://bsky.app/profile/{did}/post/{uri.split('/')[-1]}",
                      "text": content, "published_at": published.isoformat(), "indexed_at": indexed.isoformat(),
                      "source": handle, "source_tier": "league_domain", "provenance_score": 3,
                      "review_status": "unconfirmed_wording" if REVIEW.search(content) else "unreviewed"}
    return list(items.values())


def fetch_limited(url):
    request = Request(url, headers={"User-Agent": "NFL-Edge/Algorithm-Lab"})
    for attempt in range(2):
        try:
            with urlopen(request, timeout=15) as response:
                payload = response.read(1_000_001)
            break
        except HTTPError as error:
            if attempt or error.code not in (502, 503, 504) or error.headers.get("Retry-After"):
                raise
        except OSError:
            if attempt:
                raise
        sleep(1)
    if len(payload) > 1_000_000:
        raise ValueError("Feed exceeds size limit")
    return payload


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    parser.add_argument("--league-handle", help="Optional verified nfl.com Bluesky domain handle")
    args = parser.parse_args()
    if args.league_handle and not league_handle(args.league_handle):
        parser.error("Expected an nfl.com domain handle")
    now = datetime.now(timezone.utc)
    rows = []
    failure = None
    try:
        rows = digest(fetch_limited(FEED), now)
        status = "ok" if rows else "no_recent_reports"
    except (OSError, ValueError, ET.ParseError) as error:
        status = "unavailable"
        failure = f"http_{error.code}" if isinstance(error, HTTPError) else type(error).__name__
    social_status = "not_configured"
    if args.league_handle:
        try:
            query = urlencode({"actor": args.league_handle, "limit": 50})
            posts = official_posts(json.loads(fetch_limited(SOCIAL_API + "?" + query)),
                                   args.league_handle, now)
            rows.extend(posts)
            social_status = "ok" if posts else "no_recent_reports"
        except (OSError, ValueError):
            social_status = "unavailable"
    with args.output.open("x") as handle:
        json.dump({"status": status, "checked_at": now.isoformat(), "source_url": FEED,
                   "failure": failure, "social_status": social_status, "league_handle": args.league_handle, "items": rows}, handle)


if __name__ == "__main__":
    main()
