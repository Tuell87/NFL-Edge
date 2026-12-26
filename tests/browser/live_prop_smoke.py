"""Manual mobile browser smoke for the exact game detail entry point.
Run from repo root: python -m pip install playwright==1.62.0;
python -m playwright install chromium; python tests/browser/live_prop_smoke.py.
All data routes use synthetic fixtures; no sportsbook calls or live bets.
"""
import functools, http.server, threading, os
from datetime import datetime,timedelta,timezone
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
root=Path.cwd()
class Handler(http.server.SimpleHTTPRequestHandler):
 def log_message(self,*args): pass
server=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Handler,directory=str(root)))
threading.Thread(target=server.serve_forever,daemon=True).start()
event='900001'
home=dict(homeAway='home',team=dict(abbreviation='KC',displayName='Kansas City Chiefs'),score='14')
away=dict(homeAway='away',team=dict(abbreviation='MIN',displayName='Minnesota Vikings'),score='10')
start=(datetime.now(timezone.utc)-timedelta(hours=1)).isoformat()
stage='live'
header_status=dict(state='in',detail='7:14 - 2nd Quarter',description='In Progress',completed=False)
def score_route(route):
 route.fulfill(json={'events':[{'id':event,'date':start,'status':{'type':header_status},'competitions':[{'competitors':[home,away]}]}]})
def summary(route):
 if stage=='error':
  route.fulfill(status=503,body='outage');return
 stat='61' if stage=='higher' else '42'
 payload={'header':{'id':event,'competitions':[{'id':event,'status':{'type':header_status},'competitors':[home,away]}]},
          'boxscore':{'players':[{'team':{'abbreviation':'KC'},'statistics':[{'name':'rushing','keys':['rushingYards','rushingAttempts'],'athletes':[{'athlete':{'id':'1','displayName':'Synthetic Runner'},'stats':[stat,'8']}]},{'name':'receiving','keys':['receivingYards','receptions'],'athletes':[{'athlete':{'id':'1','displayName':'Synthetic Runner'},'stats':['-2','3']}]}]}]},
          'scoringPlays':[]}
 route.fulfill(json=payload)
with sync_playwright() as p:
 browser=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_EXECUTABLE') or None,headless=True,args=['--no-sandbox'])
 page=browser.new_page(viewport={'width':390,'height':844},is_mobile=True,has_touch=True)
 errors=[]
 page.on('pageerror', lambda e:errors.append(str(e)))
 page.route('**/apis/site/v2/sports/football/nfl/scoreboard',score_route)
 page.route('**/apis/site/v2/sports/football/nfl/summary?event=*',summary)
 page.route('**/data/games.json',lambda r:r.fulfill(json={'status':'ok','games':[]}))
 page.route('**/data/game_box_scores.json',lambda r:r.fulfill(json={'games':{}}))
 page.clock.install()
 page.goto(f'http://127.0.0.1:{server.server_port}/game.html?id={event}&from=weekly-td')
 expect(page.locator('#prop-tracker')).to_be_visible()
 expect(page.locator('#tracker-player option')).to_have_count(2)
 expect(page.get_by_text('Current player stats (reported)')).to_be_visible()
 player_list=page.locator('.live-player-list')
 expect(player_list).to_contain_text('3 receptions')
 expect(player_list).to_contain_text('— targets')
 page.get_by_role('searchbox',name='Search reported players by player or team').fill('impossible')
 expect(player_list).to_contain_text('No matching reported players')
 page.get_by_role('searchbox',name='Search reported players by player or team').fill('Synthetic')
 expect(player_list).to_contain_text('Synthetic Runner')
 page.locator('#tracker-player').select_option('KC|1')
 page.locator('#tracker-line').fill('60')
 page.get_by_role('button',name='Add watchline').click()
 expect(page.locator('#tracker-list')).to_contain_text('18 more yards to threshold')
 expect(page.locator('#tracker-list meter')).to_have_attribute('value','42')
 page.locator('#tracker-market').select_option('receptions');page.locator('#tracker-side').select_option('over');page.locator('#tracker-line').fill('2.5');page.get_by_role('button',name='Add watchline').click()
 expect(page.locator('#tracker-list')).to_contain_text('Threshold reached so far')
 page.locator('#tracker-market').select_option('passYards');page.locator('#tracker-line').fill('200.5');page.get_by_role('button',name='Add watchline').click()
 expect(page.locator('#tracker-list')).to_contain_text('Stat not reported or unavailable')
 assert page.evaluate('document.documentElement.scrollWidth<=innerWidth'), 'horizontal overflow at 390px'
 # Session selections survive the ordinary score refresh button.
 page.locator('#refresh-game').click();expect(page.locator('#tracker-list')).to_contain_text('18 more yards')
 # Trigger exactly the normal 60s polling callback without waiting a minute of wall time.
 stage='higher';page.clock.fast_forward(61000)
 expect(page.locator('#tracker-list')).to_contain_text('Reported: 61 yards')
 expect(page.locator('#tracker-list')).to_contain_text('Threshold reached so far')
 stage='error';page.clock.fast_forward(61000)
 expect(page.locator('#tracker-list')).to_contain_text('not current; threshold not evaluated')
 expect(page.get_by_role('button',name='Add watchline')).to_be_disabled()
 expect(page.locator('#tracker-list meter')).to_have_count(0)
 stage='higher';header_status.update(state='post',detail='Final',description='Final',completed=True)
 page.clock.fast_forward(61000);expect(page.locator('#tracker-list')).to_contain_text('Final ESPN report: 61 yards')
 expect(page.locator('#tracker-list')).to_contain_text('Not sportsbook settlement')
 page.get_by_role('button',name='Remove Synthetic Runner (KC) · Rushing yards · 60+').click()
 expect(page.locator('#tracker-list')).not_to_contain_text('60+')
 assert not errors,errors
 print('PASS: 390x844 mobile Chromium actual game page; multiple watchlines, progress meter, missing stats, session refresh, higher poll, outage stale, final report, remove, zero JS errors.')
 # Fresh browser context: pin before kickoff and reopen, with two independently saved pins.
 context=browser.new_context(viewport={'width':390,'height':844},is_mobile=True,has_touch=True)
 start=(datetime.now(timezone.utc)+timedelta(minutes=2)).isoformat()
 header_status.update(state='pre',detail='Scheduled',description='Scheduled',completed=False)
 roster={'status':'ok','checked_at':datetime.now(timezone.utc).isoformat(),'teams':[
  {'abbreviation':'KC','status':'listed','athletes':[{'player_id':'1','player':'Synthetic Runner'},{'player_id':'7','player':'Synthetic Same'}]},
  {'abbreviation':'MIN','status':'listed','athletes':[{'player_id':'8','player':'Synthetic Same'}]}]}
 context.route('**/apis/site/v2/sports/football/nfl/scoreboard',score_route)
 context.route('**/apis/site/v2/sports/football/nfl/summary?event=*',summary)
 context.route('**/data/games.json',lambda r:r.fulfill(json={'status':'ok','games':[]}))
 context.route('**/data/rosters.json',lambda r:r.fulfill(json=roster))
 context.route('**/data/game_box_scores.json',lambda r:r.fulfill(json={'games':{}}))
 context.route('**/data/odds.json',lambda r:r.fulfill(json={'status':'unavailable'}))
 url=f'http://127.0.0.1:{server.server_port}/game.html?id={event}&from=games'
 a=context.new_page();b=context.new_page()
 for t in [a,b]:
  t.on('pageerror',lambda e:errors.append(str(e)))
  t.clock.install();t.goto(url)
  expect(t.locator('#tracker-player option')).to_have_count(4)
  expect(t.locator('#tracker-readout')).to_contain_text('Game-day actives are not verified')
 def pin(t,player,line):
  t.locator('#tracker-player').select_option(player)
  t.locator('#tracker-market').select_option('receptions')
  t.locator('#tracker-line').fill(str(line))
  t.get_by_role('button',name='Pin for kickoff').click()
 pin(a,'KC|1',3);pin(b,'MIN|8',4)
 expect(a.locator('#tracker-list')).to_contain_text('Synthetic Same (MIN)')
 expect(b.locator('#tracker-list')).to_contain_text('Synthetic Runner (KC)')
 expect(a.locator('#tracker-list')).to_contain_text('waiting for reported stats')
 a.get_by_role('button',name='Remove Synthetic Same (MIN) · Receptions · 4+').click()
 expect(b.locator('#tracker-list')).not_to_contain_text('4+')
 a.close();b.close()
 reopened=context.new_page();reopened.clock.install();reopened.goto(url)
 expect(reopened.locator('#tracker-list')).to_contain_text('Synthetic Runner (KC)')
 expect(reopened.locator('#tracker-list')).not_to_contain_text('4+')
 assert reopened.evaluate('document.documentElement.scrollWidth<=innerWidth'), 'pregame horizontal overflow'
 header_status.update(state='in',detail='1st Quarter',description='In Progress',completed=False)
 stage='higher';reopened.clock.fast_forward(185000)
 expect(reopened.locator('#tracker-list')).to_contain_text('Reported: 3 receptions')
 expect(reopened.locator('#tracker-list')).to_contain_text('Threshold reached so far')
 assert not errors,errors
 print('PASS: pregame scoped roster, same-name choices, two-tab independent adds/removal, close/reopen and kickoff-to-live tracking.')
 context.close()
 browser.close()
server.shutdown()
