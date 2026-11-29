const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const home = fs.readFileSync('index.html', 'utf8');
const ranker = home.match(/function anytimeTdGames\([\s\S]+?\n}\n/)[0];
const priceCheck = home.match(/const rewardValidPrice = [^\n]+/)[0];
const rank = vm.runInNewContext(priceCheck + '\n' + ranker + '\nanytimeTdGames');
const now = Date.parse('2026-11-29T18:00:00Z');
const updated = '2026-11-29T17:00:00Z';
const row = (player, odds, fields = {}) => ({
 player, odds, side: 'Yes', market: 'player_anytime_td',
 event: 'Away @ Home', commence_time: '2026-11-30T01:00:00Z',
 bookmaker_updated: updated, ...fields,
});
const snapshot = markets => ({status: 'ok', updated_at: updated, markets});

test('anytime TD ranks at most three unique scorers per upcoming game', () => {
 const games = rank(snapshot([
  row('Long Shot', 300), row('First', -200), row('Second', -110), row('Third', 150),
  row(' first ', -300, {bookmaker_updated: '2026-11-29T16:00:00Z'}),
  row('Other Game', -350, {event: 'Other @ Hosts'}),
  row('Same Teams Next Week', 100, {commence_time: '2026-12-07T01:00:00Z'}),
 ]), now);
 const names = Array.from(games, game => Array.from(game.leaders, player => player.player));
 assert.deepEqual(names, [['First', 'Second', 'Third'], ['Other Game'], ['Same Teams Next Week']]);
 assert.equal(games[0].leaders[0].chance, 2 / 3);
 assert.equal(games[0].leaders[2].chance, 0.4);
});

test('anytime TD excludes stale, started, invalid and conflicting prices', () => {
 const data = snapshot([
  row('Valid', 120), row('Conflict', -300), row('Conflict', -400),
  row('Stale', -400, {bookmaker_updated: '2026-11-28T17:00:00Z'}),
  row('Future Update', -400, {bookmaker_updated: '2026-11-29T18:06:00Z'}),
  row('Started', -400, {commence_time: '2026-11-29T18:00:00Z'}),
  row('No', -400, {side: 'No'}), row('Yards', -400, {market: 'player_rush_yds'}),
  row('Invalid', 99), row('Missing Time', -400, {bookmaker_updated: null}),
 ]);
 assert.deepEqual(Array.from(rank(data, now)[0].leaders, player => player.player), ['Valid']);
 assert.equal(rank({...data, status: 'fetch_failed'}, now).length, 0);
 assert.equal(rank({...data, updated_at: '2026-11-28T17:00:00Z'}, now).length, 0);
});
