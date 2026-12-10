"""Compare like-for-like pregame sportsbook outcomes from one odds snapshot."""
from collections import defaultdict
from datetime import timedelta
from statistics import median

from fetch_odds import timestamp

SIDES = {"player_anytime_td": ("yes", "no"), "player_rush_yds": ("over", "under"),
         "player_reception_yds": ("over", "under")}


def name_key(value):
    return " ".join(value.casefold().split()) if isinstance(value, str) else ""


def decimal_price(odds):
    return 1 + (odds / 100 if odds > 0 else 100 / abs(odds))


def quotes(boards, now):
    grouped = defaultdict(lambda: defaultdict(lambda: defaultdict(set)))
    for board in boards:
        start = timestamp(board.get("commence_time"))
        if not start or start <= now:
            continue
        for book in board.get("bookmakers") or []:
            if not book.get("key"):
                continue
            for market in book.get("markets") or []:
                kind = market.get("key")
                updated = timestamp(market.get("last_update"))
                if kind not in SIDES or not updated or not now - timedelta(hours=24) <= updated <= now:
                    continue
                for row in market.get("outcomes") or []:
                    side, player = name_key(row.get("name")), name_key(row.get("description"))
                    odds, line = row.get("price"), row.get("point")
                    if not player or side not in SIDES[kind] or type(odds) is not int or not 100 <= abs(odds) <= 2**53-1:
                        continue
                    if kind == "player_anytime_td":
                        if line is not None:
                            continue
                    elif type(line) not in (int, float) or line % 1 != 0.5:
                        continue  # Half-yard lines cannot push.
                    key = (board.get("away_team"), board.get("home_team"), start, player, kind, line)
                    grouped[key][book["key"]][side].add((odds, updated.isoformat()))
    return grouped


def published_snapshot(feed):
    """Adapt the existing FanDuel feed when no multi-book capture is supplied."""
    boards = []
    for row in feed.get("markets", []):
        away, separator, home = row.get("event", "").partition(" @ ")
        if not separator or not away or not home:
            continue
        market = {"key": row.get("market"), "last_update": row.get("bookmaker_updated"),
                  "outcomes": [{"name": row.get("side"), "description": row.get("player"),
                                "point": row.get("line"), "price": row.get("odds")}]}
        boards.append({"commence_time": row.get("commence_time"), "away_team": away,
                       "home_team": home, "bookmakers": [{"key": "fanduel", "markets": [market]}]})
    return {"status": feed.get("status"), "source": "published FanDuel snapshot",
            "checked_at": feed.get("updated_at"), "boards": boards}


def compare(books, kind, probability):
    yes, no = SIDES[kind]
    offers, fair, implied = [], [], []
    for book, sides in sorted(books.items()):
        if len(sides.get(yes, ())) != 1:
            continue
        price, updated = next(iter(sides[yes]))
        decimal = decimal_price(price)
        raw = 1 / decimal
        implied.append(raw)
        row = {"book": book, "odds": price, "updated_at": updated,
               "ev_per_unit": probability * decimal - 1, "fair_probability": None}
        if len(sides.get(no, ())) == 1:
            opposite, other_time = next(iter(sides[no]))
            if updated == other_time:
                row["fair_probability"] = raw / (raw + 1 / decimal_price(opposite))
                fair.append(row["fair_probability"])
        offers.append(row)
    return {"offers": sorted(offers, key=lambda row: -decimal_price(row["odds"])),
            "quoted_books": len(implied), "paired_books": len(fair),
            "consensus_implied": median(implied) if len(implied) >= 2 else None,
            "consensus_fair": median(fair) if len(fair) >= 2 else None}
