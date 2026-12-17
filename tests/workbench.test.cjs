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
  assert.equal(slipTotals(legs, 10, false, 0).total, null);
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
  publishedFresh: () => true, quoteSource: () => 'fixture source', renderCoverage: () => {},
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

const source = html;
const script = source.match(/<script>([\s\S]*?)<\/script>/)[1];
const start = script.indexOf('const slipAmerican');
const end = script.indexOf('\nfunction renderSlipTotals', start);
const now = Date.parse('2026-12-17T03:00:00Z');
class TestDate extends Date { static now() { return now; } }
const stamp = distance => new Date(now + distance).toISOString();
function helpers(coverage) {
 const odds = {updated_at: stamp(-1000), coverage};
 const nodes = {};
 const get = id => nodes[id] ||= {};
 const api = new Function('slipData','slipGameFilter','slipKickoffFilter','$','slipMarket','Date',
 script.slice(start,end)+'; return {slipTotals,quoteSource,publishedFresh,oldLeg,renderCoverage};')
 (odds,'',NaN,get,market=>market,TestDate);
 return {api, nodes};
}
test('Workbench script compiles and has no joint odds or ranking generator', () => {
 assert.doesNotThrow(() => new Function(script));
 assert.doesNotMatch(source,/Most Likely Parlays|likelyTickets|likelyCandidates|Independence score/i);
});
test('manual combined only; single and separate use their actual input prices', () => {
 const {api} = helpers();
 const legs = [{price:150},{price:-200}];
 assert.equal(api.slipTotals(legs,10,false,null).total,null);
 assert.equal(api.slipTotals(legs,10,false,500).total,60);
 assert.equal(api.slipTotals(legs,10,true,null).total,40);
 assert.equal(api.slipTotals(legs.slice(0,1),10,false,500).total,25);
});
test('price identity, timestamp meaning and age are not conflated', () => {
 const {api} = helpers();
 const row = {commence_time:stamp(3600000),bookmaker_updated:stamp(-5000),
   bookmaker:'FanDuel',provider:'PropLine',quote_timestamp_kind:'provider_last_seen'};
 assert.match(api.quoteSource(row),/Book: FanDuel · Source: PropLine · provider last seen:/);
 assert.equal(api.publishedFresh(row,now),true);
 assert.equal(api.oldLeg({kind:'published',row},now+3600001),true);
 assert.equal(api.oldLeg({kind:'linked',kickoff:now-1},now),true);
 assert.equal(api.oldLeg({kind:'manual'},now),false);
 assert.match(source,/const hasPayout = validStake && !retained/);
});
test('legacy, missing, and partial coverage are explicit', () => {
 const legacy = helpers();
 legacy.api.renderCoverage();
 assert.match(legacy.nodes['slip-coverage'].textContent,/Coverage unknown/);
 const partial = helpers([{event:'A @ B',market:'h2h',provider:'The Odds API',status:'credit_limited'}]);
 partial.api.renderCoverage();
 assert.match(partial.nodes['slip-coverage'].textContent,/Partial/);
 assert.match(partial.nodes['slip-coverage-body'].textContent,/The Odds API.*credit limit/);
});

test('adding or removing a leg clears the manually entered combined price', () => {
 const add = source.slice(source.indexOf('function addSlipLeg'),source.indexOf('let slipRoster'));
 const remove = source.slice(source.indexOf("remove.addEventListener('click'"),source.indexOf('item.append(title'));
 assert.match(add,/\$\('slip-combined-price'\)\.value = ''/);
 assert.match(remove,/\$\('slip-combined-price'\)\.value = ''/);
});

test('fresh but ambiguously matched published entries are withheld from the calculator', () => {
 const row = {event:'A @ B',market:'player_rush_yds',provider:'The Odds API',commence_time:stamp(3600000),bookmaker_updated:stamp(-5000)};
 const {api} = helpers([{...row,status:'ambiguous_identity',commence_time:stamp(3600000+600000)}]);
 assert.equal(api.publishedFresh(row,now),false);
 assert.equal(api.publishedFresh({...row,provider:'PropLine'},now),true);
});
