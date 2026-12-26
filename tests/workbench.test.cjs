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
test('no third-party scripts or credentials',()=>{assert.doesNotMatch(html.replace('<script src="./live-scoreboard.js"></script>','').replace('<script src="./game-identity.js"></script>',''),/<script[^>]+src=/);assert.doesNotMatch(html,/localStorage|api\.the-odds-api\.com/);});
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
  'slip-add': {}, 'slip-compare': {}, 'slip-feed': {},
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
  publishedProps: props, slipScheduleReady:true, slipScheduleAttempted:true, slipGameFilter: 'Away @ Home', slipKickoffFilter: Date.parse(kickoff),
  slipLabel: selection => selection.player, slipAmerican: String, slipSearchKey: value => value.toLowerCase(),
  publishedFresh: () => true, quoteSource: () => 'fixture source', renderCoverage: () => {}, scopedRows:()=>({rows:[props[0],props[1],props[4]]}),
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


test('price picker includes independent game market rows even when player feed is empty', () => {
 const vm = require('node:vm');
 const code = script.slice(script.indexOf('function snapshotSelections'),script.indexOf('function exactQuoteMath'));
 const api = vm.runInNewContext(code+'\nsnapshotSelections',{
  slipFreshTimestamp: (value,t) => Date.parse(value) <= t+300000 && t-Date.parse(value)<=86400000,
  slipPriceValid: price => Number.isSafeInteger(price) && Math.abs(price)>=100,
  GameIdentity:require('../game-identity.js'),slipTdMarket:'player_anytime_td',slipLabel: r=>[r.market,r.side,r.line].join(' ')
 });
 const common = {event:'A @ B',commence_time:stamp(3600000),bookmaker_updated:stamp(-1000),odds:-110,player:''};
 const all = [
  {...common,market:'h2h',side:'A',line:null},
  {...common,market:'spreads',side:'B',line:2.5},
  {...common,market:'totals',side:'Over',line:46.5},
  {...common,market:'h2h',side:'Other team',line:null},
  {...common,market:'spreads',side:'A',line:'-1.5'},
  {...common,market:'totals',side:'A',line:46.5},
  {...common,market:'totals',side:'Under',line:46.5,bookmaker_updated:stamp(-86400001)},
  {...common,market:'totals',side:'Under',line:46.5,commence_time:stamp(-1)},
  {...common,market:'totals',side:'Under',line:46.5,player:'not a game price'},
  {...common,market:'player_anytime_td',side:'Yes',line:null,player:'Not a game price'},
  null
 ];
 const td={...common,market:'player_anytime_td',side:'Yes',line:null,player:'P'};
 const badTd={...td,line:1};
 const rush={...common,market:'player_rush_yds',side:'Over',line:52.5,player:'Q'};
 const unpriced={...rush,odds:null};
 const data = {status:'no_markets',updated_at:stamp(-1000),game_markets:all,markets:[td,rush]};
 assert.deepEqual(Array.from(api(data,now),r=>r.market).sort(),['h2h','spreads','totals']);
 data.status='ok'; data.markets=[td,badTd,rush,unpriced];
 assert.deepEqual(Array.from(api(data,now),r=>r.market).sort(),['h2h','player_anytime_td','player_rush_yds','spreads','totals']);
 data.updated_at=stamp(-86400001);
 assert.equal(api(data,now).length,0);
});

test('exact same selection price math handles negative, positive, even and invalid prices', () => {
 const vm = require('node:vm');
 const code=script.slice(script.indexOf('const slipDecimal'),script.indexOf('const slipKey'))
   +script.slice(script.indexOf('function exactQuoteMath'),script.indexOf('let priceReference'));
 const calc=vm.runInNewContext(code+'\nexactQuoteMath');
 const r=calc(-120,110);
 assert.equal(r.better,'B');
 assert.ok(Math.abs(r.breakEvenA-54.5454545)<1e-5);
 assert.ok(Math.abs(r.breakEvenB-47.6190476)<1e-5);
 assert.ok(Math.abs(r.profitA-8.3333333)<1e-5);
 assert.ok(Math.abs(r.profitB-11)<1e-10);
 assert.ok(Math.abs(r.difference-2.6666667)<1e-5);
 assert.equal(calc(100,-100).better,'equal');
 assert.equal(calc(150,120).better,'A');
 for (const bad of [0,NaN,null,undefined,99,-99,100.1,Infinity,100001,'+120']) assert.equal(calc(bad,100),null);
});

test('comparison requires exact selection, matching terms, and fresh snapshot reference', () => {
 const vm = require('node:vm');
 const nodes=Object.fromEntries(['price-check-selection','price-check-a','price-check-b','price-check-confirm','price-check-result','price-check-results','price-check-a-be','price-check-b-be','price-check-a-profit','price-check-b-profit','price-check-reference'].map(id=>[id,{}]));
 const $=id=>nodes[id];
 const code=script.slice(script.indexOf('const slipDecimal'),script.indexOf('const slipKey'))
  +script.slice(script.indexOf('function exactQuoteMath'),script.indexOf('function useSelectedPrice'));
 let fresh = true;
 const set=vm.runInNewContext(code+';({run:renderPriceCheck,ref:row=>priceReference=row});',{
  $,fmt:n=>n.toFixed(2),publishedFresh:()=>fresh,quoteSource:()=> 'Fixture',slipGameFilter:''
 });
 nodes['price-check-a'].value='-120'; nodes['price-check-b'].value='110';
 nodes['price-check-selection'].value='';
 set.run(); assert.equal(nodes['price-check-results'].hidden,true);
 nodes['price-check-selection'].value='A @ B · Over 46.5';
 set.run(); assert.match(nodes['price-check-result'].textContent,/Confirm the exact same game/);
 nodes['price-check-confirm'].checked=true;
 set.run(); assert.equal(nodes['price-check-results'].hidden,false);
 assert.equal(nodes['price-check-a-be'].textContent,'54.55%');
 assert.equal(nodes['price-check-b-be'].textContent,'47.62%');
 assert.match(nodes['price-check-result'].textContent,/not an estimate of hit chance or value/);
 set.ref({bookmaker_updated:stamp(-1000)});
 fresh=false; set.run(); assert.equal(nodes['price-check-results'].hidden,true);
 assert.match(nodes['price-check-result'].textContent,/stale or its game has started/);
});

test('comparison clears matching confirmation after edits and keeps published reference locked', () => {
 assert.match(html,/price-check-confirm'\)\.checked = false; renderPriceCheck\(\)/);
 assert.match(html,/price-check-selection'\)\.readOnly = true/);
 assert.match(html,/price-check-a'\)\.readOnly = true/);
 assert.match(html,/Clear snapshot; use both manual prices/);
});

test('full Workbench entry point supports game prices and manual or snapshot comparison without a pick model', async () => {
 const vm=require('node:vm');
 class Elem {
  constructor(value='') { this.value=value;this.children=[];this.handlers={};this.textContent='';this.hidden=false; }
  addEventListener(event,fn) { (this.handlers[event] ||= []).push(fn); }
  dispatch(event) { for (const fn of this.handlers[event] || []) fn(); }
  get options() { return this.children; }
  get selectedOptions() { return this.children.filter(option=>option.value===this.value); }
  append(...children) { this.children.push(...children); }
  add(option,before) { const i=this.children.indexOf(before); if (i<0)this.children.push(option);else this.children.splice(i,0,option); }
  replaceChildren(...children) { this.children=children;this.value=children[0]?.value??''; }
  focus() { this.focused=true; }
  setAttribute() {}
 }
 class Opt {
  constructor(text,value,attrs='') {this.textContent=text;this.value=value;this.attrs=attrs;}
  hasAttribute(name) {return this.attrs.includes(name);}
 }
 const fields={};
 for (const match of html.matchAll(/<([a-z][a-z0-9]*)\b([^>]*\bid="([^"]+)"[^>]*)>/g)) {
  fields[match[3]]=new Elem(match[2].match(/\bvalue="([^"]*)"/)?.[1]??'');
  fields[match[3]].hidden=/\bhidden\b/.test(match[2]);
  fields[match[3]].disabled=/\bdisabled\b/.test(match[2]);
 }
 for (const m of html.matchAll(/<select[^>]*\bid="([^"]+)"[^>]*>([\s\S]*?)<\/select>/g)) {
  const e=fields[m[1]];
  let selected=null;
  for (const row of m[2].matchAll(/<option([^>]*)>([\s\S]*?)<\/option>/g)) {
   const o=new Opt(row[2],row[1].match(/\bvalue="([^"]*)"/)?.[1]??row[2],row[1]);
   e.children.push(o);
   if (/\bselected\b/.test(row[1])) selected=o;
  }
  e.value=(selected??e.children[0])?.value??'';
 }
 let browserTime=now;
 class BrowserDate extends Date { static now() {return browserTime;} }
 const base={event:'Away @ Home',commence_time:stamp(4500000),bookmaker_updated:stamp(-5000),odds:-120,
  player:'',provider:'The Odds API',provider_event_id:'provider-a',bookmaker:'fanduel',quote_timestamp_kind:'market_updated'};
 const snapshot={status:'ok',updated_at:stamp(-1000),coverage:[],markets:[{...base,market:'player_anytime_td',side:'Yes',line:null,player:'Runner',odds:150}],
  game_markets:[{...base,market:'h2h',side:'Away',line:null},{...base,market:'spreads',side:'Home',line:-3.5},
   {...base,market:'spreads',side:'Home',line:2.5},{...base,market:'totals',side:'Over',line:42.5,event:'Other @ Else',provider_event_id:'provider-b',commence_time:stamp(7200000)}]};
 const window=new Elem();const doc=new Elem();doc.getElementById=id=>{assert.ok(fields[id],id+' exists in actual HTML');return fields[id];};
 doc.createElement=()=>new Elem();
 const scheduleGames=[
  {id:'1001',start:stamp(3600000),state:'pre',away:{name:'Away'},home:{name:'Home'},score_checked_at:stamp(-1000)},
  {id:'1002',start:stamp(7200000),state:'pre',away:{name:'Other'},home:{name:'Else'},score_checked_at:stamp(-1000)},
 ];
 let releaseInitial;
 const initial=new Promise(resolve=>{releaseInitial=resolve;});
 let scheduleReads=0;
 const context=vm.createContext({
  GameIdentity:require('../game-identity.js'),LiveScoreboard:{load:async()=>{if(scheduleReads++===0)await initial;return {games:scheduleGames.map(g=>({...g}))};}},
  document:doc,window,Date:BrowserDate,location:{hash:'',search:''},setInterval(){},Option:Opt,URLSearchParams,
  fetch:async url=>({ok:true,json:async()=>url.includes('odds.json')?snapshot:{teams:[],players:[],games:[]}})
 });
 vm.runInContext(script,context);
 await new Promise(resolve=>setImmediate(resolve));
 const set=(id,value,event='change')=>{fields[id].value=value;fields[id].dispatch(event);};
 // Odds arriving before the schedule cannot be added or compared globally.
 assert.equal(fields['slip-quote'].options.length,1);
 assert.match(fields['slip-feed'].textContent,/Checking schedule/);
 set('slip-quote','0');fields['slip-add'].dispatch('click');fields['slip-compare'].dispatch('click');
 assert.equal(fields['slip-legs'].children.length,0);
 assert.notEqual(fields['price-check'].open,true);
 releaseInitial();await new Promise(resolve=>setImmediate(resolve));
 assert.equal(fields['slip-game-picker'].options.length,3);
 assert.equal(fields['slip-quote'].options.length,6);
 // A provider-only row can be considered only after a successful schedule check,
 // and it cannot retain an unbound price after a matching schedule later appears.
 const extra={...base,event:'Extra @ Home',commence_time:stamp(10800000),market:'player_anytime_td',player:'Extra Runner',side:'Yes',line:null,provider_event_id:'extra-a'};
 snapshot.markets.push(extra,{...extra,provider:'PropLine',provider_event_id:'extra-b',odds:125});
 vm.runInContext("publishedProps=snapshotSelections(slipData,Date.now());filterSlipProps();",context);
 let external=fields['slip-quote'].options.find(o=>o.textContent.includes('Extra Runner')&&o.textContent.includes('The Odds API'));
 set('slip-quote',external.value);fields['slip-add'].dispatch('click');fields['slip-compare'].dispatch('click');
 set('price-check-b','110','input');fields['price-check-confirm'].checked=true;fields['price-check-confirm'].dispatch('change');
 assert.equal(fields['slip-legs'].children.length,1);
 assert.equal(fields['price-check-results'].hidden,false);
 assert.notEqual(fields['slip-return'].textContent,'—');
 scheduleGames.push({id:'1003',start:stamp(10800000),state:'pre',away:{name:'Extra'},home:{name:'Home'},score_checked_at:stamp(-1000)});
 browserTime=now+60001;window.dispatch('focus');await new Promise(resolve=>setImmediate(resolve));
 assert.equal(fields['price-check-results'].hidden,true);
 assert.equal(fields['slip-return'].textContent,'—');
 set('slip-game-picker',JSON.stringify(['Extra @ Home',now+10800000,'1003']));
 external=fields['slip-quote'].options.find(o=>o.textContent.includes('Extra Runner')&&o.textContent.includes('PropLine'));
 set('slip-quote',external.value);fields['slip-add'].dispatch('click');
 assert.equal(fields['slip-legs'].children.length,1);
 assert.match(fields['slip-error'].textContent,/already on the slip/);
 fields['slip-legs'].children[0].children[2].dispatch('click');
 fields['price-check-clear'].dispatch('click');
 set('slip-game-picker','');
 scheduleGames.pop();snapshot.markets.splice(-2);
 browserTime=now+120002;window.dispatch('focus');await new Promise(resolve=>setImmediate(resolve));
 vm.runInContext("publishedProps=snapshotSelections(slipData,Date.now());filterSlipProps();",context);
 assert.equal(fields['slip-legs'].children.length,0);
 // Linked query records retain only an exact source-independent selection key.
 vm.runInContext("const linkedRow={event:'Away @ Home',market:'h2h',player:'',side:'Away',line:null}; addSlipLeg({label:'Linked test',game:'Away @ Home|'+new Date("+String(now+4500000)+").toISOString(),key:'legacy-linked',price:-120,kind:'linked',exactKey:exactLegacyKey(linkedRow,linkedRow.event,"+String(now+4500000)+"),source:'Linked unverified input'});",context);
 const linkedQuote=fields['slip-quote'].options.find(o=>o.textContent.includes('Moneyline')&&o.textContent.includes('Away @ Home'));
 set('slip-quote',linkedQuote.value);fields['slip-add'].dispatch('click');
 assert.equal(fields['slip-legs'].children.length,1);assert.match(fields['slip-error'].textContent,/already on the slip/);
 fields['slip-legs'].children[0].children[2].dispatch('click');
 set('slip-game-picker',JSON.stringify(['Away @ Home',now+3600000,'1001']));
 assert.equal(fields['slip-quote'].options.length,5);
 set('slip-market','spreads');
 assert.equal(fields['slip-player'].disabled,true);
 assert.equal(fields['slip-quote'].options.length,3);
 // A roster-only player may be removed by asynchronous option rendering.
 set('slip-market','player_reception_yds');
 vm.runInContext("slipRoster=[{team:'Away',athletes:[{player:'Fixture Player'}]}];renderSlipPlayers();",context);
 set('slip-player','fixture player');
 set('slip-manual-name','Fixture Player · Over 49.5','input');
 set('slip-manual-price','-110','input');
 vm.runInContext("slipRoster=[{team:'Away',athletes:[{player:'Fixture Player'},{player:'Another Fixture'}]}];renderSlipPlayers();",context);
 assert.equal(fields['slip-player'].value,'fixture player');
 assert.equal(fields['slip-manual-name'].value,'Fixture Player · Over 49.5');
 assert.equal(fields['slip-manual-price'].value,'-110');
 vm.runInContext("slipRoster=[{team:'Away',athletes:[{player:'Another Fixture'}]}];renderSlipPlayers();",context);
 assert.equal(fields['slip-player'].value,'');
 assert.equal(fields['slip-manual-name'].value,'');
 assert.equal(fields['slip-manual-price'].value,'');
 assert.match(fields['slip-error'].textContent,/Selection changed/);
 // Manual draft begins on game A and must not follow a changed game/player/market.
 set('slip-market','player_reception_yds');
 set('slip-manual-name','Player A · Over 49.5','input');
 set('slip-manual-price','-110','input');
 window.dispatch('focus');
 assert.equal(fields['slip-manual-price'].value,'-110');
 assert.equal(fields['slip-manual-name'].value,'Player A · Over 49.5');
 set('slip-player','runner');
 assert.equal(fields['slip-manual-price'].value,'');
 assert.equal(fields['slip-manual-name'].value,'');
 set('slip-manual-name','Runner · Over 49.5','input');
 set('slip-manual-price','-110','input');
 set('slip-game-picker',JSON.stringify(['Other @ Else',now+7200000,'1002']));
 assert.equal(fields['slip-manual-price'].value,'');
 assert.equal(fields['slip-manual-name'].value,'');
 set('slip-manual-name','Player B · Over 49.5','input');
 fields['slip-add-manual'].dispatch('click');
 assert.equal(fields['slip-legs'].children.length,0);
 set('slip-manual-price','110','input');
 set('slip-manual-name','Player B · Over 50.5','input');
 assert.equal(fields['slip-manual-price'].value,'');
 set('slip-manual-price','120','input');
 fields['slip-add-manual'].dispatch('click');
 assert.equal(fields['slip-legs'].children.length,1);
 assert.match(fields['slip-legs'].children[0].children[1].textContent,/Other @ Else.*T.*Manually entered price/);
 set('slip-game-picker',JSON.stringify(['Away @ Home',now+3600000,'1001']));
 assert.equal(fields['slip-legs'].children.length,1);
 set('slip-market','spreads');
 const option=fields['slip-quote'].options.find(o=>o.textContent.includes('-3.5'));
 set('slip-quote',option.value);
 fields['slip-add'].dispatch('click');
 assert.equal(fields['slip-legs'].children.length,2);
 set('slip-game-picker','');
 set('slip-quote',option.value);
 fields['slip-add'].dispatch('click');
 assert.equal(fields['slip-legs'].children.length,2);
 assert.match(fields['slip-error'].textContent,/already on the slip/);
 const second=fields['slip-quote'].options.find(o=>o.textContent.includes('+2.5'));
 set('slip-quote',second.value);
 fields['slip-add'].dispatch('click');
 assert.equal(fields['slip-legs'].children.length,3);
 set('slip-game-picker',JSON.stringify(['Away @ Home',now+3600000,'1001']));
 set('slip-quote',second.value);
 fields['slip-add'].dispatch('click');
 assert.equal(fields['slip-legs'].children.length,3);
 assert.match(fields['slip-error'].textContent,/already on the slip/);
 set('slip-mode','separate');
 assert.notEqual(fields['slip-return'].textContent,'—');
 set('slip-quote',option.value);
 fields['slip-compare'].dispatch('click');
 assert.equal(fields['price-check'].open,true);
 assert.equal(fields['price-check-a'].readOnly,true);
 assert.equal(fields['price-check-a'].value,'-120');
 assert.match(fields['price-check-selection'].value,/-3\.5 · Away @ Home/);
 assert.match(fields['price-check-reference'].textContent,/Book: FanDuel · Source: The Odds API/);
 set('price-check-b','110','input');
 assert.equal(fields['price-check-results'].hidden,true);
 fields['price-check-confirm'].checked=true;
 fields['price-check-confirm'].dispatch('change');
 assert.equal(fields['price-check-results'].hidden,false);
 assert.match(fields['price-check-result'].textContent,/Quote B pays \$2\.67 more/);
 set('price-check-b','125','input');
 assert.equal(fields['price-check-results'].hidden,true);
 assert.equal(fields['price-check-confirm'].checked,false);
 fields['price-check-confirm'].checked=true;
 fields['price-check-confirm'].dispatch('change');
 // An asynchronous reschedule blocks retained prices without changing their labels.
 const original=scheduleGames[0];
 scheduleGames[0]={...original,start:stamp(3660000)};
 browserTime=now+180003;
 window.dispatch('focus');
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(fields['price-check-results'].hidden,true);
 assert.equal(fields['slip-return'].textContent,'—');
 assert.match(fields['slip-legs'].children[1].children[0].textContent,/-3.5/);
 scheduleGames[0]=original;
 browserTime=now+240004;
 window.dispatch('focus');
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(fields['price-check-results'].hidden,false);
 assert.notEqual(fields['slip-return'].textContent,'—');
 // ESPN starts 15 minutes before provider clock; both retained references stop at ESPN kickoff.
 browserTime=now+3600001;
 window.dispatch('focus');
 assert.equal(fields['price-check-results'].hidden,true);
 assert.equal(fields['slip-return'].textContent,'—');
 assert.match(fields['price-check-result'].textContent,/game has started/);
 fields['price-check-clear'].dispatch('click');
 assert.equal(fields['price-check-a'].readOnly,false);
 set('price-check-selection','Any exact selection','input');set('price-check-a','100','input');set('price-check-b','-100','input');
 fields['price-check-confirm'].checked=true;fields['price-check-confirm'].dispatch('change');
 assert.match(fields['price-check-result'].textContent,/Equivalent payout/);
});
