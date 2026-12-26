"""Exercise player workspace using only synthetic, dated fixture records."""
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import urlparse
import json
from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parents[2]
NOW = datetime.now(timezone.utc)
past = (NOW - timedelta(days=2)).isoformat()
start = (NOW + timedelta(days=1)).isoformat()
next_start = (NOW + timedelta(days=8)).isoformat()
recent = {"status":"ok","checked_at":NOW.isoformat(),"players":[
    {"event_id":"100","game_date":past,"game":"Team A @ Team B","player":"Same Name","team":"Team A","category":"receiving","stats":{"REC":"3"}},
    {"event_id":"101","game_date":past,"game":"Team C @ Team D","player":"Same Name","team":"Team C","category":"rushing","stats":{"YDS":"10"}}
]}
schedule = {"status":"ok","checked_at":NOW.isoformat(),"games":[
    {"id":"201","start":start,"state":"pre","away":{"name":"Team A"},"home":{"name":"Team B"}},
    {"id":"202","start":next_start,"state":"pre","away":{"name":"Team A"},"home":{"name":"Team B"}},
    {"id":"203","start":next_start,"state":"pre","away":{"name":"Team C"},"home":{"name":"Team D"}}
]}
matchups = {"status":"ok","checked_at":NOW.isoformat(),"matchups":[
    {"event_id":"201","game_start":start,"player":"Same Name","team":"Team A","opponent":"Team B","market":"receiving"},
    {"event_id":"202","game_start":next_start,"player":"Same Name","team":"Team A","opponent":"Team B","market":"rushing"},
    {"event_id":"201","game_start":next_start,"player":"Mismatched date","team":"Team A","opponent":"Team B","market":"rushing"}
]}
matchups["opponent_contexts"]=[{
    "event_id":"201","game_start":start,"opponent":"Team B","status":"descriptive_only","games":3,
    "first_game_date":(NOW-timedelta(days=20)).isoformat(),"last_game_date":(NOW-timedelta(days=2)).isoformat(),
    "history_checked_at":NOW.isoformat(),"passing_yards_allowed":600,"pass_attempts_allowed":75,"receptions_allowed":45,
    "def_sacks_credited":3,"def_dropbacks_proxy":78,"off_sacks_suffered":3,"off_dropbacks_proxy":63}]
fixtures={"/data/players.json":recent,"/data/matchups.json":matchups,"/data/games.json":schedule}
def route_handler(route):
    path=urlparse(route.request.url).path
    if path in fixtures:
        route.fulfill(status=200, content_type="application/json",body=json.dumps(fixtures[path]))
    elif path in ("/players.html","/matchups.html","/search-choices.js","/mobile-navigation.css"):
        file=ROOT/path[1:]
        route.fulfill(status=200,path=str(file))
    else:
        route.abort()
with sync_playwright() as pw:
    browser=pw.chromium.launch(headless=True)
    page=browser.new_page(viewport={"width":390,"height":844})
    page.route("**/*",route_handler)
    errors=[]
    page.on("pageerror",lambda error: errors.append(str(error)))
    page.goto("http://nfl-edge.test/players.html")
    expect(page.locator("#players article")).to_have_count(2)
    page.select_option("#search-choice","games")
    expect(page.locator("#selected-game-filter")).to_have_attribute("open","")
    page.locator("#selected-game-options input").first.check()
    expect(page.locator("#players article")).to_have_count(1)
    page.get_by_role("button",name="Toggle stats for Same Name").click()
    expect(page.get_by_text("REC: 3",exact=False)).to_be_visible()
    page.get_by_role("link",name="Upcoming matchups").click()
    expect(page.locator("#selected-game-options input")).to_have_count(3)
    expect(page.locator("#checked")).to_contain_text("Matchups checked")
    expect(page.locator("#list article")).to_have_count(2)
    page.select_option("#search-choice","games")
    page.locator("#selected-game-options input").first.check()
    expect(page.locator("#list article")).to_have_count(1)
    expect(page.locator("#list")).not_to_contain_text("Mismatched date")
    expect(page.locator("#list")).to_contain_text("8.00 gross passing yards allowed per attempt")
    page.get_by_role("button",name="Toggle details for Same Name").click()
    expect(page.get_by_text("Opponent historical context (descriptive only)",exact=True)).to_be_visible()
    expect(page.get_by_text("3.8% credited sacks per proxy dropback",exact=False)).to_be_visible()
    expect(page.get_by_text("No reconciled rushing context",exact=False)).to_be_visible()
    page.locator("#selected-game-options input").nth(1).check()
    expect(page.locator("#list article")).to_have_count(2)
    page.select_option("#search-choice","name:Same Name")
    expect(page.locator("#list article")).to_have_count(2)
    page.locator("#selected-game-clear").click()
    page.select_option("#search-choice","games")
    page.locator("#selected-game-options input").nth(2).check()
    expect(page.locator("#status")).to_contain_text("No matchup rows for selected games")
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    matchups["checked_at"] = (NOW - timedelta(days=2)).isoformat()
    page.reload()
    expect(page.locator("#status")).to_contain_text("snapshot stale")
    expect(page.locator("#list article")).to_have_count(0)
    assert not errors,errors
    browser.close()
print("PASS player workspace selected games and dated rows (synthetic Chromium)")
