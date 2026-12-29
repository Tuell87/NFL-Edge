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
from urllib.parse import urlparse, quote as urlquote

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
        "provider": "The Odds API",
        "provider_event_id": "provider-a" if event == "Away Team @ Home Team" else "provider-b",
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


def open_workbench(browser, data, suffix=""):
    page = browser.new_page(viewport=VIEWPORT, is_mobile=True, has_touch=True, device_scale_factor=1)
    errors = []
    unexpected_requests = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("console", lambda message: errors.append(message.text) if message.type == "error" else None)
    # Freeze the exact Date.now() source that the application uses for freshness.
    page.add_init_script(f"Date.now = () => {millis(0)};")

    def handle(route):
        parsed = urlparse(route.request.url)
        if parsed.netloc == "site.api.espn.com":
            route.fulfill(body=json.dumps({"events":[]}),content_type="application/json",headers={"access-control-allow-origin":"*"})
            return
        if f"{parsed.scheme}://{parsed.netloc}" != ORIGIN:
            unexpected_requests.append(route.request.url)
            route.abort()
            return
        if parsed.path in {"/workbench.html","/game.html","/matchups.html"}:
            route.fulfill(body=(ROOT / parsed.path.lstrip("/")).read_text(encoding="utf-8"), content_type="text/html")
        elif parsed.path in {"/game-identity.js","/live-scoreboard.js","/live-game.js","/live-prop-tracker.js","/search-choices.js"}:
            route.fulfill(body=(ROOT / parsed.path.lstrip("/")).read_text(),content_type="application/javascript")
        elif parsed.path == "/mobile-navigation.css":
            route.fulfill(body=(ROOT / "mobile-navigation.css").read_text(encoding="utf-8"), content_type="text/css")
        elif parsed.path == "/data/odds.json":
            route.fulfill(body=json.dumps(data), content_type="application/json")
        elif parsed.path == "/data/games.json":
            route.fulfill(body=json.dumps({"status":"ok","checked_at":stamp(0),"games":[
                {"id":"1001","start":stamp(3600),"state":"pre","away":{"name":"Away Team","abbreviation":"AW"},"home":{"name":"Home Team","abbreviation":"HM"}},
                {"id":"1002","start":stamp(7200),"state":"pre","away":{"name":"Else Team","abbreviation":"EL"},"home":{"name":"Another Team","abbreviation":"AN"}},
                {"id":"1003","start":stamp(10800),"state":"pre","away":{"name":"No Price Team","abbreviation":"NP"},"home":{"name":"No Quote Team","abbreviation":"NQ"}}
            ]}),content_type="application/json")
        elif parsed.path == "/data/matchups.json":
            route.fulfill(body=json.dumps({"status":"ok","checked_at":stamp(0),"matchups":[]}),content_type="application/json")
        elif parsed.path in {"/data/rosters.json", "/data/players.json", "/data/td_context.json"}:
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
    page.goto(f"{ORIGIN}/workbench.html{suffix}", wait_until="domcontentloaded")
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
        expect(page.locator("#slip-game-picker option")).to_have_count(4)
        # Choose the exact event/kickoff, not whichever row happens to be first.
        game_value = json.dumps(["Away Team @ Home Team", millis(3600), "1001"], separators=(",", ":"))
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
        expect(page.locator("#price-check-reference")).to_contain_text("Book: FanDuel · Source: The Odds API")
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


def manual_scope_binding(browser):
    page, errors, unexpected = open_workbench(browser, FIXTURE)
    try:
        game = page.get_by_label("Game", exact=True)
        market = page.get_by_label("Market", exact=True)
        manual = page.locator("#slip-manual")
        label = page.locator("#slip-manual-name")
        price = page.locator("#slip-manual-price")
        add = page.get_by_role("button", name="Add manual selection", exact=True)
        one = json.dumps(["Away Team @ Home Team", millis(3600), "1001"], separators=(",", ":"))
        two = json.dumps(["Else Team @ Another Team", millis(7200), "1002"], separators=(",", ":"))
        game.select_option(one)
        market.select_option("player_reception_yds")
        expect(manual).to_have_attribute("open", "")
        label.fill("Player A · Over 49.5")
        price.fill("-110")
        page.evaluate("window.dispatchEvent(new Event('focus'))")
        expect(label).to_have_value("Player A · Over 49.5")
        expect(price).to_have_value("-110")
        page.get_by_label("Choose a player (player props only)", exact=True).select_option("a runner")
        expect(label).to_have_value("")
        expect(price).to_have_value("")
        label.fill("A Runner · Over 49.5")
        price.fill("-110")
        game.select_option(two)
        expect(label).to_have_value("")
        expect(price).to_have_value("")
        label.fill("Player B · Over 49.5")
        add.click()
        expect(page.locator("#slip-legs li")).to_have_count(0)
        price.fill("110")
        label.fill("Player B · Over 50.5")
        expect(price).to_have_value("")
        price.fill("120")
        add.click()
        expect(page.locator("#slip-legs li")).to_have_count(1)
        expect(page.locator("#slip-legs li").first).to_contain_text("Else Team @ Another Team")
        expect(page.locator("#slip-legs li").first).to_contain_text("Player B · Over 50.5 · +120")
        label.fill("Another Player · Over 40.5")
        price.fill("150")
        market.select_option("player_rush_yds")
        expect(price).to_have_value("")
        expect(page.locator("#slip-legs li")).to_have_count(1)
        # Deliberately unscoped free-form remains available.
        game.select_option("")
        label.fill("An exact game · another side · Over 40.5")
        price.fill("130")
        add.click()
        expect(page.locator("#slip-legs li")).to_have_count(2)
        assert not errors, errors
        assert not unexpected, unexpected
        no_overflow(page)
    finally:
        page.close()


def game_workbench_roundtrip(browser):
    # The provider clock is intentionally 15 minutes later than the ESPN kickoff.
    data = {**FIXTURE, "markets":[{**q,"commence_time":stamp(4500)} for q in FIXTURE["markets"]],
            "game_markets":[{**q,"commence_time":stamp(4500)} if q["provider_event_id"]=="provider-a" else q for q in FIXTURE["game_markets"]]}
    page, errors, unexpected = open_workbench(browser, data)
    try:
        page.goto(f"{ORIGIN}/game.html?id=1001&from=games")
        expect(page.locator("#price-preview")).to_contain_text("Moneyline")
        page.locator("#game-workbench").click()
        expect(page.locator("#slip-game-picker")).to_have_value(json.dumps(["Away Team @ Home Team", millis(3600),"1001"],separators=(",",":")))
        expect(page.locator("#slip-quote option")).to_have_count(8)
        expect(page.locator("#slip-game-return")).to_have_attribute("href","./game.html?id=1001&from=games")
        page.locator("#slip-game-return").click()
        expect(page.locator("#title")).to_have_text("Away Team at Home Team")
        assert not errors, errors
        assert not unexpected, unexpected
    finally:
        page.close()
    page, errors, unexpected = open_workbench(browser,{"status":"failed","updated_at":stamp(0),"markets":[],"game_markets":[]})
    try:
        expect(page.locator("#slip-game-picker option")).to_have_count(4)
        page.get_by_label("Game", exact=True).select_option(json.dumps(["No Price Team @ No Quote Team",millis(10800),"1003"],separators=(",",":")))
        expect(page.locator("#slip-quote option")).to_have_count(1)
        expect(page.locator("#slip-manual-scope")).to_contain_text("No Price Team @ No Quote Team")
        page.locator("#slip-manual-name").fill("No Price Team · Moneyline")
        page.locator("#slip-manual-price").fill("125")
        page.get_by_role("button",name="Add manual selection",exact=True).click()
        expect(page.locator("#slip-legs li")).to_have_count(1)
        expect(page.locator("#slip-legs li").first).to_contain_text("No Price Team @ No Quote Team")
        no_overflow(page)
        assert not errors, errors
        assert not unexpected, unexpected
    finally:
        page.close()


def navigation_flow(browser):
    # Real page transitions, entirely local assets and synthetic empty feeds.
    for width in (320, 390, 430):
        page = browser.new_page(viewport={"width": width, "height": 844}, is_mobile=True,
                                has_touch=True, device_scale_factor=1)
        def handle(route):
            parsed = urlparse(route.request.url)
            if parsed.netloc == "site.api.espn.com":
                route.fulfill(body=json.dumps({"events": []}), content_type="application/json",
                              headers={"access-control-allow-origin": "*"})
                return
            if f"{parsed.scheme}://{parsed.netloc}" != ORIGIN:
                route.abort()
                return
            if parsed.path.startswith("/data/"):
                route.fulfill(body=json.dumps({"status": "ok", "games": [], "players": [], "teams": [], "markets": [], "checked_at": stamp(0), "updated_at": stamp(0)}), content_type="application/json")
                return
            file = ROOT / (parsed.path.lstrip("/") or "index.html")
            if file.is_file() and file.suffix in {".html", ".js", ".css"}:
                types = {".html": "text/html", ".js": "application/javascript", ".css": "text/css"}
                route.fulfill(body=file.read_text(encoding="utf-8"), content_type=types[file.suffix])
            else:
                route.fulfill(status=204)
        page.route("**/*", handle)
        try:
            def nav_fits(selector):
                bar = page.locator(selector)
                expect(bar).to_be_visible()
                assert bar.locator("a,button").count() == 4
                assert bar.evaluate("""el => [...el.querySelectorAll('a,button')].every(b => {
                    const r=b.getBoundingClientRect(); return r.left>=0 && r.right<=innerWidth+1 && r.height>=44 && r.bottom<=innerHeight+1;
                })"""), (width, page.url)
            page.goto(f"{ORIGIN}/#odds")
            nav_fits("nav.mobile-tabs")
            expect(page.locator("#panel-odds")).to_be_visible()
            expect(page.get_by_text("More odds tools", exact=True)).to_be_visible()
            expect(page.locator("#panel-odds details")).not_to_have_attribute("open", "")
            page.get_by_role("link", name="Open Odds Workbench", exact=False).click()
            expect(page.get_by_role("heading", name="Odds Workbench", exact=True)).to_be_visible()
            nav_fits("nav.mobile-sections")
            page.get_by_role("link", name="Boost & bonus calculator", exact=True).click()
            expect(page.locator("#panel-rewards")).to_be_visible()
            expect(page.locator("#tab-more")).to_have_attribute("aria-selected", "true")
            page.go_back()
            expect(page.get_by_role("heading", name="Odds Workbench", exact=True)).to_be_visible()
            page.goto(f"{ORIGIN}/history.html")
            nav_fits("nav.mobile-sections")
            page.locator("nav.mobile-sections").get_by_role("link", name="Research", exact=True).click()
            expect(page.locator("#panel-more")).to_be_visible()
            expect(page.locator("#panel-research")).to_be_visible()
            expect(page.get_by_role("tab", name="Research", exact=True)).to_have_attribute("aria-selected", "true")
            groups = page.locator("#panel-research details.research-group")
            expect(groups).to_have_count(5)
            for group in groups.all():
                expect(group.locator("summary")).to_be_visible()
                expect(group).not_to_have_attribute("open", "")
                group.locator("summary").click()
                expect(group.locator("a").first).to_be_visible()
                group.locator("summary").click()
                expect(group).not_to_have_attribute("open", "")
            for label, panel in [("Research home","research"),("Project & help","project"),("Rewards","rewards")]:
                page.get_by_role("link", name=label, exact=True).click()
                expect(page.locator("#panel-"+panel)).to_be_visible()
            # Hash navigation back and forward, including old deep links.
            page.go_back()
            expect(page.locator("#panel-project")).to_be_visible()
            page.go_forward()
            expect(page.locator("#panel-rewards")).to_be_visible()
            for route, panel in [("more","research"),("research","research"),("project","project"),("rewards","rewards")]:
                page.goto(f"{ORIGIN}/#{route}")
                expect(page.locator("#panel-"+panel)).to_be_visible()
                expect(page.get_by_role("tab", name="Research", exact=True)).to_have_attribute("aria-selected", "true")
            page.get_by_role("tab", name="Research", exact=True).click()
            expect(page.locator("#panel-research")).to_be_visible()
            page.get_by_role("tab", name="Research", exact=True).press("Home")
            expect(page.locator("#panel-games")).to_be_visible()
            page.get_by_role("tab", name="Games", exact=True).press("End")
            expect(page.locator("#panel-research")).to_be_visible()
            page.goto(f"{ORIGIN}/")
            expect(page.locator("#panel-games")).to_be_visible()
            page.goto(f"{ORIGIN}/scorecard.html")
            nav_fits("nav.mobile-sections")
            expect(page.locator("nav.mobile-sections a[aria-current=true]")).to_have_text("Research")
            page.goto(f"{ORIGIN}/?view=weekly-td")
            expect(page.locator("#weekly-td")).to_be_visible()
            expect(page.locator("#weekly-td-back")).to_be_visible()
            page.locator("#weekly-td-back a").click()
            expect(page.locator("#panel-odds")).to_be_visible()
            expect(page.locator("#weekly-td-open")).to_be_visible()
        finally:
            page.close()
        print(f"PASS {width}px: four-section navigation, old routes, Workbench to Rewards and browser back")


def planner_flow(browser):
    page, errors, unexpected = open_workbench(browser, FIXTURE)
    try:
        page.locator("#parlay-planner summary").click()
        expect(page.locator("#planner-games input")).to_have_count(3)
        page.locator("#planner-all").click()
        page.locator("#planner-count").select_option("3")
        page.locator("#planner-build").click()
        expect(page.locator("#planner-result")).to_contain_text("No eligible 3-leg result")
        page.locator("#planner-count").select_option("2")
        page.locator("#planner-goal").select_option("chance")
        page.locator("#planner-build").click()
        expect(page.locator("#planner-result")).to_contain_text("no validated joint outcome model")
        page.locator("#planner-goal").select_option("payout")
        page.locator("#planner-build").click()
        expect(page.locator("#planner-result")).to_contain_text("without actual combined-ticket quotes")
        page.locator("#planner-goal").select_option("long")
        page.locator("#planner-build").click()
        expect(page.locator("#planner-legs li")).to_have_count(2)
        expect(page.locator("#planner-legs")).to_contain_text("Away Team @ Home Team")
        expect(page.locator("#planner-legs")).to_contain_text("Else Team @ Another Team")
        expect(page.locator("#slip-legs li")).to_have_count(0)
        page.locator("#planner-use").click()
        expect(page.locator("#slip-legs li")).to_have_count(2)
        expect(page.locator("#slip-return")).to_have_text("—")
        expect(page.locator("#slip-combined-price")).to_have_value("")
        page.locator("#planner-build").click()
        page.locator("#planner-use").click()
        expect(page.locator("#planner-result")).to_contain_text("nothing was changed")
        expect(page.locator("#slip-legs li")).to_have_count(2)
        page.evaluate(f"Date.now = () => {millis(3601)}; window.dispatchEvent(new Event('focus'));")
        expect(page.locator("#planner-result")).to_contain_text("Build again")
        expect(page.locator("#slip-return")).to_have_text("—")
        no_overflow(page)
        assert not errors, errors
        assert not unexpected, unexpected
    finally:
        page.close()


def planner_handoff_flow(browser):
    import copy
    fixture=copy.deepcopy(FIXTURE)
    other=quote("totals","Over",46.5,240,event="Else Team @ Another Team",start=7200)
    other["bookmaker"]="draftkings"
    fixture["game_markets"].append(other)
    first=quote("h2h","Away Team",None,150)
    first["bookmaker"]="Draft Kings"
    fixture["game_markets"].append(first)
    unknown=quote("totals","Over",46.5,400,event="Else Team @ Another Team",start=7200)
    unknown.pop("bookmaker")
    fixture["game_markets"].append(unknown)
    conflict=quote("totals","Under",46.5,900,event="Else Team @ Another Team",start=7200)
    conflict["bookmaker"]="draftkings"
    conflict["bookmaker_title"]="FanDuel"
    fixture["game_markets"].append(conflict)
    suffix="?plannerGames="+urlquote(json.dumps([["1001",millis(3600),"Away Team","Home Team"],["1003",millis(10800),"No Price Team","No Quote Team"]]))+"#parlay-planner"
    page,errors,unexpected=open_workbench(browser,fixture,suffix)
    try:
        expect(page.locator("#planner-handoff-status")).to_contain_text("2 of 2")
        expect(page.locator("#planner-games input:checked")).to_have_count(2)
        expect(page.locator("#planner-legs li")).to_have_count(0)
        expect(page.locator("#slip-legs li")).to_have_count(0)
        page.locator("#planner-count").select_option("2")
        page.locator("#planner-build").click()
        expect(page.locator("#planner-result")).to_contain_text("1 selected upcoming games")
        expect(page.locator("#planner-back")).to_have_text("Back to original matchups")
        expect(page.locator("#planner-book option[value='']")).to_have_text("Any sportsbook (may mix)")
        page.locator("#planner-games input:checked").last.uncheck()
        expect(page.locator("#planner-games input:checked")).to_have_count(1)
        page.locator("#planner-back").click()
        expect(page.locator("#selected-game-options input:checked")).to_have_count(2)
        page.locator("#planner-handoff").click()
        expect(page.locator("#planner-handoff-status")).to_contain_text("2 of 2")
        page.locator("#planner-market").select_option("player_anytime_td")
        expect(page.locator("#planner-book option[value='']")).to_have_text("FanDuel only in this selection")
        page.locator("#planner-book").select_option("fanduel")
        page.locator("#planner-market").select_option("player_receptions")
        expect(page.locator("#planner-book option[value='']")).to_have_text("No eligible prices for selected games and market")
        expect(page.locator("#planner-book")).to_have_value("fanduel")
        expect(page.locator("#planner-book option[value='fanduel']")).to_have_text("FanDuel · no eligible quotes")
        page.locator("#planner-clear").click()
        expect(page.locator("#planner-games input:checked")).to_have_count(0)
        page.locator("#planner-back").click()
        expect(page.locator("#selected-game-options input:checked")).to_have_count(2)
        page.locator("#planner-handoff").click()
        page.locator("#planner-all").click()
        page.locator("#planner-count").select_option("2")
        page.locator("#planner-goal").select_option("long")
        page.locator("#planner-build").click()
        expect(page.locator("#planner-result")).to_contain_text("Mixed sportsbooks (includes unknown)")
        expect(page.locator("#planner-book option[value='']")).to_have_text("Any sportsbook (includes unknown)")
        page.locator("#planner-book").select_option("draftkings")
        page.locator("#planner-build").click()
        expect(page.locator("#planner-result")).to_contain_text("Single sportsbook: DraftKings")
        expect(page.locator("#planner-legs")).not_to_contain_text("+900")
        page.locator("#planner-count").select_option("3")
        page.locator("#planner-build").click()
        expect(page.locator("#planner-result")).to_contain_text("2 selected upcoming games")
        assert page.locator("#planner-book option[value='']").count()==1
        assert page.locator("#planner-book option[value='unknown']").count()==0
        no_overflow(page)
        assert not errors,errors
        assert not unexpected,unexpected
    finally: page.close()
    suffix="?plannerGames="+urlquote(json.dumps([["1001",millis(3601),"Away Team","Home Team"],["1003",millis(10800),"No Price Team","No Quote Team"]]))
    page,errors,unexpected=open_workbench(browser,{},suffix)
    try:
        expect(page.locator("#planner-handoff-status")).to_contain_text("kickoff changed")
        expect(page.locator("#planner-games input:checked")).to_have_count(1)
        expect(page.locator("#planner-book option")).to_have_count(1)
    finally: page.close()
    suffix="?plannerGames="+urlquote(json.dumps([["1001",millis(3600),"Wrong Team","Home Team"]]))
    page,errors,unexpected=open_workbench(browser,fixture,suffix)
    try:
        expect(page.locator("#planner-handoff-status")).to_contain_text("ordered teams changed")
        expect(page.locator("#planner-games input:checked")).to_have_count(0)
        page.locator("#planner-back").click()
        expect(page.locator("#planner-handoff-status")).to_contain_text("unavailable or changed")
        expect(page.locator("#selected-game-options input:checked")).to_have_count(0)
        expect(page.locator("#selected-game-status")).to_contain_text("No games selected")
    finally: page.close()


def ask_edge_flow(browser):
    data = {**FIXTURE, "markets": [
        *FIXTURE["markets"],
        quote("player_anytime_td", "Yes", None, -175, player="Second Runner"),
        quote("player_anytime_td", "Yes", None, -190, player="Another Runner",
              event="Else Team @ Another Team", start=7200),
        quote("player_anytime_td", "Yes", None, -300, player="Excluded Other Book") | {"bookmaker": "draftkings"},
        quote("player_anytime_td", "Yes", None, -250, player="Historical Runner") | {"bookmaker_updated": stamp(-10800)},
    ]}
    page, errors, unexpected = open_workbench(browser, data, "#ask-edge")
    # At the anchor it is still yesterday in Eastern Time. Move to just after midnight.
    page.evaluate(f"Date.now = () => {millis(660)}")
    page.locator("#ask-example").click()
    expect(page.locator("#ask-td-list li")).to_have_count(3)
    expect(page.locator("#ask-td-list li").first).to_contain_text("Another Runner")
    expect(page.locator("#ask-combinations")).to_contain_text("Top 3: Another Runner, Second Runner, A Runner")
    expect(page.locator("#ask-combinations")).to_contain_text("Top 6: Only 3 eligible scorers")
    expect(page.locator("#ask-status")).to_contain_text("2 of 3 verified upcoming games")
    expect(page.locator("#slip-legs li")).to_have_count(0)
    no_overflow(page)
    for wording in (
        "Looking at the games that are going to be playing today, who is most likely to score a touchdown? Top three, top four, top five, and top six.",
        "Can you tell me who’s most likely to score a touchdown today? Top 3, 4, 5 and 6.",
    ):
        page.locator("#ask-question").fill(wording)
        page.get_by_role("button", name="Ask", exact=True).click()
        expect(page.locator("#ask-td-list li")).to_have_count(3)
        expect(page.locator("#ask-combinations")).to_contain_text("Top 3: Another Runner, Second Runner, A Runner")
        expect(page.locator("#ask-combinations")).to_contain_text("Top 6: Only 3 eligible scorers")
        expect(page.locator("#ask-status")).to_contain_text("Ranked among eligible FanDuel prices")
        expect(page.locator("#slip-legs li")).to_have_count(0)
    page.locator("#ask-question").fill("Top 3 anytime TD scorers today across all games")
    page.get_by_role("button", name="Ask", exact=True).click()
    expect(page.locator("#ask-td-list li")).to_have_count(3)
    expect(page.locator("#ask-combinations")).to_contain_text("Top 3: Another Runner, Second Runner, A Runner")
    expect(page.locator("#ask-combinations")).not_to_contain_text("Top 6:")
    for unsupported in (
        "Today's top 3 TDs for Dolphins",
        "Who is most likely to score two touchdowns today?",
        "Top 3 players to score two touchdowns today",
        "Top 3 legs anytime TD today",
        "Who is most likely to score a TD in the top 3 games today?",
        "Top 3 of today's NFL games with anytime touchdown scorers",
        "Top 3 TD scorer picks from the top 2 games today",
        "Top 3 TD scorers in today's game",
    ):
        page.locator("#ask-example").click()
        expect(page.locator("#ask-td-list li")).to_have_count(3)
        expect(page.locator("#ask-historical")).to_be_visible()
        # Exercise the submit path independently of input-change clearing.
        page.evaluate("""() => {
            window.askEdgeFetches = 0;
            if (!window.originalAskEdgeFetch) window.originalAskEdgeFetch = window.fetch;
            window.fetch = (...args) => {
                window.askEdgeFetches++;
                return window.originalAskEdgeFetch(...args);
            };
        }""")
        page.locator("#ask-question").evaluate("(el, value) => { el.value = value; }", unsupported)
        page.get_by_role("button", name="Ask", exact=True).click()
        expect(page.locator("#ask-td-list")).to_be_hidden()
        expect(page.locator("#ask-td-list li")).to_have_count(0)
        expect(page.locator("#ask-combinations")).to_be_hidden()
        expect(page.locator("#ask-combinations p")).to_have_count(0)
        expect(page.locator("#ask-historical")).to_be_hidden()
        assert page.evaluate("window.askEdgeFetches") == 0
        expect(page.locator("#ask-status")).to_contain_text("Other markets, teams, dates")
        expect(page.locator("#ask-status")).to_contain_text("game subsets or game rankings")
        expect(page.locator("#ask-status")).to_contain_text("not a player scoring twice")
        expect(page.locator("#slip-legs li")).to_have_count(0)
    page.locator("#ask-example").click()
    expect(page.locator("#ask-td-list li")).to_have_count(3)
    page.evaluate(f"Date.now = () => {millis(8000)}")
    page.evaluate("window.dispatchEvent(new Event('focus'))")
    expect(page.locator("#ask-td-list")).to_be_hidden()
    expect(page.locator("#ask-status")).to_contain_text("No eligible results")
    expect(page.locator("#ask-status")).to_contain_text("Tap Ask again to refresh")
    assert not errors, errors
    assert not unexpected, unexpected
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
            manual_scope_binding(browser)
            game_workbench_roundtrip(browser)
            planner_flow(browser)
            planner_handoff_flow(browser)
            ask_edge_flow(browser)
            navigation_flow(browser)
            print("PASS 390×844 partial feed: game markets usable, missing player prop manual-only, no overflow or errors")
        finally:
            browser.close()


if __name__ == "__main__":
    main()
