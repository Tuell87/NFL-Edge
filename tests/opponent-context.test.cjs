const test=require('node:test'),assert=require('node:assert/strict');
const {reportedOpponentContext}=require('../search-choices.js');
const now=Date.parse('2026-12-26T19:00Z');
const row={event_id:'17',game_start:'2026-12-27T18:00Z',opponent:'Team B'};
const c={...row,status:'descriptive_only',games:3,first_game_date:'2026-12-01T00:00Z',last_game_date:'2026-12-15T00:00Z',history_checked_at:'2026-12-26T18:00Z',passing_yards_allowed:600,pass_attempts_allowed:75,receptions_allowed:45,def_sacks_credited:3,def_dropbacks_proxy:78,off_sacks_suffered:3,off_dropbacks_proxy:63};
test('reported opponent context exact event, count, denominators, explicit historical only',()=>{
 const r=reportedOpponentContext({opponent_contexts:[c]},row,now);
 assert.match(r.pass,/8.00 gross/);assert.match(r.sacks,/3.8%/);
 assert.match(r.offenseSacks,/4.8%/);assert.match(r.sample,/3 reconciled reported games/);
});
test('withhold wrong event, stale sample, same-day future and contradictory counts',()=>{
 for(const change of [{event_id:'18'},{game_start:'2026-12-28T18:00Z'},{opponent:'Team C'},{games:2},
   {history_checked_at:'2026-12-24T18:00Z'},{last_game_date:'2026-12-26T02:00Z'},{pass_attempts_allowed:0},
   {receptions_allowed:76},{def_dropbacks_proxy:75},{off_dropbacks_proxy:3}, {passing_yards_allowed:null}])
   assert.equal(reportedOpponentContext({opponent_contexts:[{...c,...change}]},row,now),null);
 assert.equal(reportedOpponentContext({opponent_contexts:[c,c]},row,now),null);
 assert.equal(reportedOpponentContext({opponent_contexts:[c]},row,Date.parse('2026-12-27T19:00Z')),null);
});
