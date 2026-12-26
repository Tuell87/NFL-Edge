"""Exercise the real Workbench in Chromium at an iPhone-like viewport.

Run from any directory after installing Playwright and its Chromium browser:
  python3 tests/browser/workbench_price_smoke.py

Every request is fulfilled from the checked-out HTML/CSS or a synthetic fixture.
No real sportsbook, odds service, credential, or bet is accessed.
"""
from datetime import datetime, timedelta, timezone
import json
import os
from pathlib import Path
from urllib.parse import urlparse

from playwright.sync_api import expect, sync_playwright


ROOT = Path(__file__).resolve().parents[2]
ORIGIN = "http://nfl-edge.test"
ANCHOR = datetime(2026, 12, 26, 4, 50, tzinfo=timezone.utc)
VIEWPORT = {"width": 390, "height": 844}


def stamp(seconds):
    return (ANCHOR + timedelta(seconds=seconds)).isoformat()


def millis(seconds):
    return int((ANCHOR + timedelta(seconds=seconds)).timestamp() * 1000)


def quote(market, side, line, odds, *, player="", event="Away Team @ Home Team", start=3600):
    return {
        "market": market,
        "player": player,
        "side": side,
        "line": line,
        "odds": odds,
        "event": event,
        "commence_time": stamp(start),
        "bookmaker": "fanduel",
        "provider": "The Odds API (synthetic fixture)",
        "quote_timestamp_kind": "market_updated",
        "bookmaker_updated": stamp(-600),
    }


FIXTURE = {
    "status": "ok",
    "updated_at": stamp(0),
    "coverage": [],
    "markets": [
        quote("player_anytime_td", "Yes", None, 150, player="A Runner"),
        quote("player_rush_yds", "Over", 52.5, -115, player="A Runner"),
    ],
    "game_markets": [
        quote("h2h", "Away Team", None, 110),
        quote("spreads", "Home Team", -3.5, -120),
        quote("totals", "Over", 45.5, -110),
        quote("totals", "Under", 45.5, -115),
        quote("spreads", "Home Team", 2.5, 130),
        quote("totals", "Over", 44.5, -108, event="Else Team @ Another Team", start=7200),
    ],
}


def open_workbench(browser, data):
    page = browser.new_page(viewport=VIEWPORT, is_mobile=True, has_touch=True, device_scale_factor=1)
    errors = []
    unexpected_requests = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("console", lambda message: errors.append(message.text) if message.type == "error" else None)
    # Freeze the exact Date.now() source that the application uses for freshness.
    page.add_init_script(f"Date.now = () => {millis(0)};")

    def handle(route):
        parsed = urlparse(route.request.url)
        if f"{parsed.scheme}://{parsed.netloc}" != ORIGIN:
            unexpected_requests.append(route.request.url)
            route.abort()
            return
        if parsed.path == "/workbench.html":
            route.fulfill(body=(ROOT / "workbench.html").read_text(encoding="utf-8"), content_type="text/html")
        elif parsed.path == "/mobile-navigation.css":
            route.fulfill(body=(ROOT / "mobile-navigation.css").read_text(encoding="utf-8"), content_type="text/css")
        elif parsed.path == "/data/odds.json":
            route.fulfill(body=json.dumps(data), content_type="application/json")
        elif parsed.path in {"/data/rosters.json", "/data/players.json", "/data/games.json"}:
            route.fulfill(
                body=json.dumps({"status": "ok", "teams": [], "players": [], "games": []}),
                content_type="application/json",
            )
        elif parsed.path == "/favicon.ico":
            route.fulfill(status=204)
        else:
            unexpected_requests.append(route.request.url)
            route.abort()

    page.route("**/*", handle)
    page.goto(f"{ORIGIN}/workbench.html", wait_until="domcontentloaded")
    page.wait_for_function("!document.querySelector('#slip-feed').textContent.startsWith('Loading')")
    expect(page.get_by_role("heading", name="Odds Workbench", exact=True)).to_be_visible()
    return page, errors, unexpected_requests


def no_overflow(page):
    size = page.evaluate("""() => ({
        width: window.innerWidth,
        client: document.documentElement.clientWidth,
        scroll: document.documentElement.scrollWidth
    })""")
    assert size["width"] == 390, size
    assert size["scroll"] <= size["client"] <= 390, size


def choose_price(page, text):
    options = page.locator("#slip-quote option")
    # Require unambiguous fixture identity, then select the option's actual value.
    matches = [option for option in options.all() if text in option.text_content()]
    assert len(matches) == 1, [o.text_content() for o in matches]
    page.get_by_label("Published selection", exact=True).select_option(matches[0].get_attribute("value"))


def compare_snapshot_and_manual(browser):
    page, errors, unexpected = open_workbench(browser, FIXTURE)
    try:
        expect(page.locator("#slip-quote option")).to_have_count(9)
        expect(page.locator("#slip-game-picker option")).to_have_count(3)
        # Choose the exact event/kickoff, not whichever row happens to be first.
        game_value = json.dumps(["Away Team @ Home Team", millis(3600)], separators=(",", ":"))
        page.get_by_label("Game", exact=True).select_option(game_value)
        expect(page.locator("#slip-quote option")).to_have_count(8)
        page.get_by_label("Market", exact=True).select_option("spreads")
        expect(page.get_by_label("Choose a player (player props only)", exact=True)).to_be_disabled()
        expect(page.locator("#slip-quote option")).to_have_count(3)
        choose_price(page, "Spread · Home Team · -3.5")
        page.get_by_role("button", name="Compare with another quote", exact=True).click()
        expect(page.locator("#price-check")).to_have_attribute("open", "")
        expect(page.get_by_label("Quote A American odds", exact=True)).to_have_value("-120")
        expect(page.get_by_label("Exact selection", exact=True)).to_have_value(
            f"Spread · Home Team · -3.5 · Away Team @ Home Team · {stamp(3600).replace('+00:00', '.000Z')}"
        )
        expect(page.locator("#price-check-reference")).to_contain_text("Book: FanDuel · Source: The Odds API (synthetic fixture)")
        expect(page.get_by_label("Quote A American odds", exact=True)).to_have_attribute("readonly", "")
        expect(page.get_by_label("Exact selection", exact=True)).to_have_attribute("readonly", "")
        quote_b = page.get_by_label("Quote B American odds", exact=True)
        confirm = page.get_by_role("checkbox", name="I checked both prices are for the same game", exact=False)
        quote_b.fill("110")
        expect(page.locator("#price-check-results")).to_be_hidden()
        confirm.check()
        expect(page.locator("#price-check-results")).to_be_visible()
        expect(page.locator("#price-check-a-be")).to_have_text("54.55%")
        expect(page.locator("#price-check-b-be")).to_have_text("47.62%")
        expect(page.locator("#price-check-result")).to_contain_text("Quote B pays $2.67 more")
        expect(page.locator("#price-check-result")).to_contain_text("not an estimate of hit chance or value")
        no_overflow(page)
        quote_b.fill("125")
        expect(page.locator("#price-check-results")).to_be_hidden()
        expect(confirm).not_to_be_checked()
        confirm.check()
        expect(page.locator("#price-check-results")).to_be_visible()
        # Advancing the simulated time to kickoff invalidates this reference.
        page.evaluate(f"Date.now=()=>{millis(3600)+1}; window.dispatchEvent(new Event('focus'));")
        expect(page.locator("#price-check-results")).to_be_hidden()
        expect(page.locator("#price-check-result")).to_contain_text("game has started")
        page.get_by_role("button", name="Clear snapshot; use both manual prices", exact=True).click()
        page.get_by_label("Exact selection", exact=True).fill("Game · exact total Under 45.5")
        page.get_by_label("Quote A American odds", exact=True).fill("100")
        quote_b.fill("-100")
        confirm.check()
        expect(page.locator("#price-check-result")).to_contain_text("Equivalent payout")
        no_overflow(page)
        assert not errors, errors
        assert not unexpected, unexpected
    finally:
        page.close()


def partial_feed(browser):
    page, errors, unexpected = open_workbench(browser, {**FIXTURE, "status": "no_markets", "markets": []})
    try:
        expect(page.locator("#slip-quote option")).to_have_count(7)
        page.get_by_label("Market", exact=True).select_option("player_rush_yds")
        expect(page.locator("#slip-quote option")).to_have_count(1)
        expect(page.locator("#slip-feed")).to_contain_text("No current matching prices")
        expect(page.locator("#slip-manual")).to_have_attribute("open", "")
        no_overflow(page)
        assert not errors, errors
        assert not unexpected, unexpected
    finally:
        page.close()


def main():
    with sync_playwright() as playwright:
        executable = os.environ.get("PLAYWRIGHT_CHROMIUM_EXECUTABLE")
        options = {"headless": True, **({"executable_path": executable} if executable else {})}
        browser = playwright.chromium.launch(**options)
        try:
            compare_snapshot_and_manual(browser)
            print("PASS 390×844: exact market, signed line, source, confirmation, payout math, edit reset, expiry, manual comparison, no overflow or errors")
            partial_feed(browser)
            print("PASS 390×844 partial feed: game markets usable, missing player prop manual-only, no overflow or errors")
        finally:
            browser.close()


if __name__ == "__main__":
    main()
