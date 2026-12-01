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

const matchupSource = home.match(/function anytimeTdMatchups\([\s\S]+?\n}\n/)[0];
const groupSource = home.match(/function gameGroup\([^\n]+/)[0];
const contextSource = home.match(/function tdContextLeaders\([\s\S]+?\n}\n/)[0];
const matchSchedule = vm.runInNewContext([groupSource, contextSource, matchupSource, 'anytimeTdMatchups'].join('\n'));
const scheduled = (id, away, home, start = '2026-11-30T01:00:00Z', state = 'pre') => ({
 id, away: {name: away}, home: {name: home}, start, state,
});

test('upcoming ESPN games remain selectable when the odds feed fails', () => {
 const games = matchSchedule([
  scheduled('espn-1', 'Away', 'Home'),
  scheduled('espn-2', 'Other', 'Hosts'),
  scheduled('live', 'Live', 'Hosts', '2026-11-30T01:00:00Z', 'in'),
  scheduled('started', 'Past', 'Hosts', '2026-11-29T17:00:00Z'),
 ], rank({status: 'fetch_failed'}, now), now);
 assert.deepEqual(Array.from(games, game => [game.key, game.leaders.length]), [['espn-1', 0], ['espn-2', 0]]);
});

test('rankings attach only to the scheduled matchup with matching teams and kickoff', () => {
 const games = matchSchedule([
  scheduled('espn-1', 'away', 'HOME', '2026-11-30T01:15:00Z'),
  scheduled('espn-2', 'Away', 'Home', '2026-12-07T01:00:00Z'),
  scheduled('wrong-home', 'Home', 'Away'),
 ], rank(snapshot([row('First', -200)]), now), now);
 const byId = Object.fromEntries(Array.from(games, game => [game.key, game]));
 assert.equal(byId['espn-1'].leaders[0].player, 'First');
 assert.equal(byId['espn-2'].leaders.length, 0);
 assert.equal(byId['wrong-home'].leaders.length, 0);
});

test('weekly board keeps started and uncovered games and excludes next week', () => {
 const source = home.match(/function weeklyTdGames\([\s\S]+?\n}\n/)[0];
 const weekly = vm.runInNewContext(source + '\nweeklyTdGames');
 const games = [
  {id:'priced', start:'2026-11-29T18:00Z', schedule_week:'current'},
  {id:'next', start:'2026-12-06T18:00Z', schedule_week:'next'},
  {id:'started', start:'2026-11-26T18:00Z', state:'post', schedule_week:'current'},
  {id:'uncovered', start:'2026-11-29T21:00Z', schedule_week:'current'},
 ];
 const rows = weekly(games, [{key:'priced', leaders:[{player:'Example'}]}, {key:'next',leaders:[{player:'Other'}]}]);
 assert.deepEqual(Array.from(rows, entry => [entry.game.id, entry.leaders.length]),
  [['started', 0], ['priced', 1], ['uncovered', 0]]);
});

test('fresh ESPN context can promote a player outside the market top three and suppress an injury', () => {
 const schedule = [scheduled('espn-1', 'Away', 'Home')];
 const quotes = rank(snapshot([row('Injured', -200), row('First', -130), row('Second', 100), row('Promoted', 125)]), now);
 const games = {'espn-1': {start: schedule[0].start, players: {
  injured: {injury: 'OUT'},
  promoted: {games: 6, scored: 6, opportunities: 10, recent_opportunities: 15, opponent_multiplier: 1.4},
 }}};
 const [game] = matchSchedule(schedule, quotes, now, {checked_at: updated, games});
 assert.deepEqual(Array.from(game.leaders, player => player.player), ['Promoted', 'First', 'Second']);
 assert.equal(game.leaders[0].chance, 100 / 225);
 assert.ok(game.leaders[0].estimate > game.leaders[0].chance);
 const [stale] = matchSchedule(schedule, quotes, now, {checked_at:'2026-11-28T17:00Z', games});
 assert.deepEqual(Array.from(stale.leaders, player => player.player), ['Injured', 'First', 'Second']);
});
