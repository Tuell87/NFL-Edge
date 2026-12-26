const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {playerGameKey,playerGameChoices,playerGameFilter,upcomingPlayerData}=require('../search-choices.js');
const now=Date.parse('2026-12-26T10:00Z'), start='2026-12-26T21:30Z', next='2026-12-27T21:30Z';
const game=(id,start,state='pre')=>({id,start,state,away:{name:'Team A'},home:{name:'Team B'}});
const schedule={status:'ok',checked_at:'2026-12-26T09:59Z',games:[game('1',start),game('2',next),game('3',start,'post')]};
test('selected games retain same matchup at separate exact event IDs and dates; reject duplicate IDs and stale schedule',()=>{
 const options=playerGameChoices([],schedule,true,now);assert.equal(options.length,2);
 const ambiguous={...schedule,games:[...schedule.games,game('1',next)]};assert.equal(playerGameChoices([],ambiguous,true,now).length,1);
 assert.deepEqual(playerGameChoices([],{...schedule,checked_at:'2026-12-24T00:00Z'},true,now),[]);
 assert.deepEqual(playerGameChoices([],null,true,now),[]);
});
test('upcoming selected rows must match exact event time and both teams, not player name or historical event',()=>{
 const choices=new Map(playerGameChoices([],schedule,true,now));const selected=new Set([playerGameKey('1',start)]);
 const row={event_id:'1',game_start:start,team:'Team A',opponent:'Team B',player:'Same Name'};
 assert.ok(playerGameFilter(row,selected,true,choices,now));
 for(const wrong of [{...row,event_id:'2'},{...row,game_start:next},{...row,opponent:'Team C'},{...row,game_start:null,game_date:start}])
   assert.equal(playerGameFilter(wrong,selected,true,choices,now),false);
});
test('recent selection uses original event, not future schedule or name; same named game on different date remains distinct',()=>{
 const rows=[{event_id:'1',game_date:start,game:'Team A @ Team B',team:'Team A'},{event_id:'2',game_date:next,game:'Team A @ Team B',team:'Team A'}];
 const choices=new Map(playerGameChoices(rows,null,false));assert.equal(choices.size,2);
 const selected=new Set([playerGameKey('1',start)]);
 assert.ok(playerGameFilter(rows[0],selected,false,choices));assert.equal(playerGameFilter(rows[1],selected,false,choices),false);
});
test('one player workspace offers both routes, dated rows and selected-game controls; historical detail stays in Research',()=>{
 const home=fs.readFileSync('index.html','utf8');const panel=home.slice(home.indexOf('id="panel-players"'),home.indexOf('id="panel-odds"'));
 assert.ok(panel.includes('./players.html')&&panel.includes('./matchups.html'));assert.doesNotMatch(panel,/href="\.\/(history|compare)\.html"/);
 for(const path of ['players.html','matchups.html']){const html=fs.readFileSync(path,'utf8');assert.match(html,/id="selected-game-filter"/);assert.match(html,/id="selected-game-options"/);assert.match(html,/id="search-choice"/);assert.match(html,/workspace-switch/);}
 assert.match(fs.readFileSync('players.html','utf8'),/not necessarily the player’s last game/);
});

test('recent rows need matching game pair and team, exact ID and date; normalization accepts at or @',()=>{
 const row={event_id:'1',game_date:start,game:'Team A at Team B',team:'Team A'};
 const selected=new Set([playerGameKey('1',start)]);
 const choices=new Map(playerGameChoices([row],null,false));
 for(const wrong of [{...row,game:'Team C at Team D'},{...row,game:'Team A at Team C'},{...row,team:'Team X'},{...row,game:''},{...row,game:'Team A'},{...row,event_id:'2'},{...row,game_date:next}])
   assert.equal(playerGameFilter(wrong,selected,false,choices),false);
 assert.equal(playerGameFilter({...row,game:'team a @  Team b'},selected,false,choices),true);
 assert.deepEqual(playerGameChoices([row,{...row,game:'Team A at Team C'}],null,false),[]);
});
test('upcoming requires fresh matchup snapshot and live upcoming exact schedule; suppress stale and kicked-off rows even with no games selected',()=>{
 const row={event_id:'1',game_start:start,team:'Team A',opponent:'Team B'};
 const data={status:'ok',checked_at:'2026-12-26T09:59Z',matchups:[row,{...row,event_id:'2'},{...row,event_id:'3'}]};
 assert.deepEqual(upcomingPlayerData(data,schedule,now),{status:'ok',rows:[row]});
 assert.deepEqual(upcomingPlayerData({...data,checked_at:'2026-12-24T00:00Z'},schedule,now),{status:'stale',rows:[]});
 assert.deepEqual(upcomingPlayerData({...data,checked_at:null},schedule,now),{status:'stale',rows:[]});
 assert.deepEqual(upcomingPlayerData(data,null,now),{status:'schedule_unavailable',rows:[]});
 assert.deepEqual(upcomingPlayerData(data,schedule,Date.parse(start)+1),{status:'ok',rows:[]});
});
