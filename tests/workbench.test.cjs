const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const html=fs.readFileSync('workbench.html','utf8');
const index=fs.readFileSync('index.html','utf8');
const workflow=fs.readFileSync('.github/workflows/pages.yml','utf8');
test('mobile viewport',()=>assert.match(html,/name="viewport"/));
test('manual probability distinguished from prediction',()=>assert.match(html,/does not predict games/));
test('empty probability blocks EV',()=>assert.ok(html.includes("if(raw==='')")));
test('workbench includes EV and edge outputs',()=>{assert.match(html,/id="ev"/);assert.match(html,/id="edge"/);});
test('rejects invalid odds',()=>assert.ok(html.includes('Math.abs(odds)<100')));
test('rejects invalid probability',()=>assert.ok(html.includes('probability<0||probability>100')));
test('no third-party scripts or credentials',()=>{assert.doesNotMatch(html,/<script[^>]+src=/);assert.doesNotMatch(html,/localStorage|api\.the-odds-api\.com/);});
test('home navigation links to workbench',()=>assert.match(index,/href="\.\/workbench\.html"/));
test('deploy includes workbench',()=>assert.match(workflow,/cp workbench\.html _site\/workbench\.html/));

test('payout includes stake and distinguishes combined and separate selections', () => {
 const vm = require('node:vm');
 const helpers = html.slice(html.indexOf('const slipPriceValid'), html.indexOf('function renderSlipTotals'));
 vm.runInNewContext(helpers + `
  const legs = [{price: 150, game: 'a'}, {price: 200, game: 'b'}, {price: -150, game: 'c'}];
  assert.equal(slipTotals(legs.slice(0, 1), 10, false, 0).total, 25);
  assert.equal(slipTotals(legs, 10, false, 0).total, 125);
  assert.equal(slipTotals(legs, 10, true, 0).risk, 30);
  assert.equal(slipTotals(legs, 10, true, 0).total, 71.67);
  legs[1].game = 'a';
  assert.equal(slipTotals(legs, 10, false, 0).total, null);
  assert.equal(slipTotals(legs, 10, false, 650).total, 75);
  assert.equal(slipTotals(legs, 10, false, 650).risk, 10);
  legs[1].game = '';
  assert.equal(slipTotals(legs, 10, false, 0).needsQuote, true);
 `, {assert});
});

test('game-scoped Anytime TD builder filters matchup and player independently', () => {
 const vm = require('node:vm');
 const fields = {
  'slip-quote': {value: '', replaceChildren(...options) { this.options = options; }},
  'slip-search': {value: ''},
  'slip-player': {value: 'ja’marr chase'},
  'slip-market': {value: 'player_anytime_td'},
  'slip-add': {}, 'slip-feed': {},
 };
 const kickoff = '2026-12-06T18:00:00Z';
 const row = (player, event, commence_time = kickoff, market = 'player_anytime_td') => ({player, event, commence_time, market, odds: 150});
 const props = [
  row('Ja’Marr Chase', 'Away @ Home'), row('Other player', 'Away @ Home'),
  row('Chase Other', 'Other @ Hosts'), row('Ja’Marr Chase', 'Away @ Home', '2026-12-13T18:00:00Z'),
  row('Ja’Marr Chase', 'Away @ Home', kickoff, 'player_reception_yds'),
 ];
 const filter = html.slice(html.indexOf('function filterSlipProps'), html.indexOf('async function loadSlipProps'));
 vm.runInNewContext(filter + '\nfilterSlipProps();', {
  $: id => fields[id], Option: function(label, value) { Object.assign(this, {label, value}); },
  publishedProps: props, slipGameFilter: 'Away @ Home', slipKickoffFilter: Date.parse(kickoff),
  slipLabel: selection => selection.player, slipAmerican: String, slipSearchKey: value => value.toLowerCase(),
 });
 assert.equal(fields['slip-quote'].options.length, 2);
 assert.match(fields['slip-quote'].options[1].label, /Ja’Marr Chase/);
 assert.equal(fields['slip-add'].disabled, false);
});

test('parlay player choices use matching rosters when prices are unavailable', () => {
 const vm = require('node:vm');
 const source = html.slice(html.indexOf('function slipPlayerOptions'), html.indexOf('function renderSlipPlayers'));
 const names = vm.runInNewContext(source + '\nslipPlayerOptions', {
  slipSearchKey: value => value.toLowerCase(), nameOrder: new Intl.Collator('en'),
 });
 const teams = [
  {team:'Away', athletes:[{player:'Player Z'},{player:'Player A'}]},
  {team:'Home', athletes:[{player:'Player B'},{player:'Player A'}]},
  {team:'Other', athletes:[{player:'Unrelated Player'}]},
 ];
 assert.deepEqual(Array.from(names(teams, [], 'Away @ Home')), ['Player A','Player B','Player Z']);
 assert.deepEqual(Array.from(names(teams, [{player:'Listed Prop'}], 'Away @ Home')), ['Listed Prop','Player A','Player B','Player Z']);
});

test('likely parlays share strong legs, rank by chance, and reject incompatible same-game legs', () => {
 const vm = require('node:vm');
 const priceHelpers = html.slice(html.indexOf('const slipPriceValid'), html.indexOf('function slipTotals'));
 const ranking = html.slice(html.indexOf('const likelyGameKey'), html.indexOf('let likelyData'));
 vm.runInNewContext(priceHelpers + ranking + `
  const now = Date.parse('2026-12-01T00:00Z');
  const base = {event:'Away @ Home', commence_time:'2026-12-01T01:00Z', bookmaker_updated:'2026-12-01T00:00Z', player:''};
  const game_markets = [
   {...base, market:'h2h', side:'Home', odds:-300},
   {...base, market:'h2h', side:'Away', odds:270},
   {...base, market:'spreads', side:'Home', line:-6, odds:-150},
   {...base, market:'totals', side:'Over', line:45.5, odds:-130},
   {...base, market:'totals', side:'Under', line:45.5, odds:120},
  ];
  const markets = [
   {...base, market:slipTdMarket, side:'Yes', player:'Runner', odds:-190, commence_time:'2026-12-01T01:10Z'},
   {...base, market:slipTdMarket, side:'Yes', player:'Expired', odds:-999, bookmaker_updated:'2026-11-29T23:59Z'},
   {...base, market:slipTdMarket, side:'Yes', player:'Started', odds:-999, commence_time:'2026-11-30T23:59Z'},
  ];
  const candidates = likelyCandidates({updated_at: base.bookmaker_updated, markets, game_markets}, now);
  assert.equal(candidates.length, 6);
  assert.equal(new Set(candidates.map(candidate => candidate.game)).size, 1);
  const {tickets} = likelyTickets(candidates, 2, 6);
  assert.equal(tickets.length, 6);
  assert.equal(tickets[0].legs[0].row.side, 'Home');
  assert.equal(tickets[0].legs[1].row.player, 'Runner');
  assert.equal(tickets[1].legs[0].row.side, 'Home');
  assert.ok(tickets[0].chance > tickets.at(-1).chance);
  assert.ok(tickets.every(ticket => likelyCompatible(...ticket.legs)));
  assert.equal(new Set(tickets.map(ticket => JSON.stringify(ticket.legs.map(leg => leg.label)))).size, 6);
 `, {assert, slipTdMarket: 'player_anytime_td', slipMarket: String});
});
