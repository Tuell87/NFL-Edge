const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const page = fs.readFileSync('game.html', 'utf8');
const home = fs.readFileSync('index.html', 'utf8');
const code = page.match(/<script>([\s\S]+)<\/script>/)[1].replace("document.getElementById('refresh-game').addEventListener('click', () => location.reload());", '').replace('loadMatchup();', '');
const now = Date.parse('2026-11-23T18:00:00Z');
const future = '2026-11-23T19:00:00Z';
const fresh = '2026-11-23T17:55:00Z';
const game = {id: '123', start: future, away:{name:'Away'}, home:{name:'Home'}};
function elements() {
  const map = new Map();
  function createElement(tag) {
    return {tag, children:[], hidden:false, textContent:'', append(...value) {this.children.push(...value)}, replaceChildren(...value) {this.children=value}, setAttribute() {}};
  }
  const document = {createElement, getElementById(id) {
    if (!map.has(id)) map.set(id, createElement('mock'));
    return map.get(id);
  }};
  return {document, get:id=>document.getElementById(id)};
}
function sandbox(extras = {}) {
  const {document, get} = elements();
  const context = {GameIdentity:require('../game-identity.js'), document, URLSearchParams, Date: class extends Date {static now() {return now}}, ...extras};
  vm.createContext(context);
  vm.runInContext(code, context);
  return {context, get};
}
const alive = {checked_at:fresh,games:{123:{start:future,players:{
  'alex doe':{games:5, opportunities:3.4},
  'jordan sample':{injury:'QUESTIONABLE'},
  'taylor player':{injury:'OUT', games:6, opportunities:7.1},
  'taylor player jr.':{injury:'OUT', games:6, opportunities:7.1},
 }}}};

test('pregame context requires exact event, kickoff, and fresh source', () => {
  const {context}=sandbox({game, alive, assert});
  vm.runInContext(`
    assert.equal(matchingContext(game, alive).length, 3);
    assert.equal(matchingContext({...game,id:'124'}, alive), null);
    assert.equal(matchingContext({...game,start:'2026-11-23T19:01:00Z'}, alive), null);
    assert.equal(matchingContext(game, {...alive,checked_at:'2026-11-21T17:55:00Z'}), null);
    assert.equal(matchingContext(game, {...alive,checked_at:'2026-11-23T18:06:00Z'}), null);
  `, context);
});

test('ESPN context explicitly avoids assuming game-day active or expected touches', async () => {
  const {context,get}=sandbox({game, fetch:async()=>({ok:true,json:async()=>alive})});
  await vm.runInContext('showPregameContext(game)', context);
  assert.match(get('availability-status').textContent, /Game-day actives are not verified/);
  assert.match(get('usage-status').textContent, /ESPN completed-game box scores/);
  assert.match(get('usage-status').textContent, /Carries plus targets per sampled game/);
  assert.doesNotMatch(get('injury-notes').children.map(e=>e.textContent).join(' '), /Alex Doe/);
  assert.match(get('injury-notes').children[0].textContent, /Jordan Sample.*Questionable/);
  assert.match(get('recent-usage').children[0].textContent, /Alex Doe.*5 sampled/);
  const meter=get('recent-usage').children[0].children[0];
  assert.equal(meter.tag, 'meter');
  assert.ok(Number.isFinite(meter.value) && meter.max >= meter.value);
  assert.match(get('usage-status').textContent, /not a projection/);
});

test('expired or failed context is shown unavailable, not active', async () => {
  const {context,get}=sandbox({game, fetch:async()=>({ok:false})});
  await vm.runInContext('showPregameContext(game)', context);
  assert.match(get('availability-status').textContent, /unavailable.*not verified/i);
  assert.match(get('usage-status').textContent, /unavailable/);
});

test('game starts with kickoff, availability, published prices, and sourced usage rather than a probability ranking', () => {
  const order = ['game-status','availability','markets','usage'].map(id=>page.indexOf('id="'+id+'"'));
  assert.deepEqual(order,[...order].sort((a,b)=>a-b));
  assert.ok(order.every(i=>i>=0));
  assert.match(page, /Kickoff .*your time/);
  assert.match(page, /filterGame: game\.away\.name/);
  assert.match(page, /filterKickoff: game\.start/);
  assert.doesNotMatch(page+home, /#likely-parlays|most likely parlays|Rank game markets and player props by chance/i);
  assert.match(home, /Browse published prices and calculate payouts/);
});

test('game Data Card uses exact schedule ID/kickoff and discloses primary failure alongside fallback', () => {
  const snapshot={coverage:[
    {event_id:'123',commence_time:future,market:'player_anytime_td',provider:'The Odds API',status:'failed'},
    {event_id:'123',commence_time:future,market:'player_anytime_td',provider:'PropLine',status:'available'},
    {event_id:'other',commence_time:future,market:'player_rush_yds',provider:'The Odds API',status:'available'},
    {event_id:'123',commence_time:fresh,market:'player_reception_yds',provider:'The Odds API',status:'available'},
  ]};
  const {context,get}=sandbox({game,snapshot});
  vm.runInContext('showQuoteCoverage(coverageForGame(game,snapshot))',context);
  assert.equal(get('game-coverage').hidden,false);
  assert.deepEqual(get('game-coverage-list').children.map(e=>e.textContent),[
    'Anytime touchdown · The Odds API · Request failed',
    'Anytime touchdown · PropLine · Quotes reported',
  ]);
  vm.runInContext('showQuoteCoverage(coverageForGame(game,{}))',context);
  assert.equal(get('game-coverage-summary').textContent,'Price coverage unknown');
});
