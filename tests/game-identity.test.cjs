const test=require('node:test'),assert=require('node:assert/strict'),I=require('../game-identity.js');
const now=Date.parse('2026-12-26T12:00:00Z'),at=m=>new Date(now+m*60000).toISOString();
const game={id:'123',start:at(60),away:{name:'Away'},home:{name:'Home'},state:'pre',score_checked_at:at(-5)};
const row={provider:'The Odds API',provider_event_id:'provider-one',event:'Away @ Home',market:'h2h',player:'',side:'Away',line:null,commence_time:at(60),odds:-110,bookmaker_updated:at(-5)};
const resolve=(rows,games=[game],g=game,coverage=[],updated_at=at(-2))=>I.resolve(g,games,{status:'ok',markets:rows.filter(r=>r.market.startsWith('player_')),game_markets:rows.filter(r=>!r.market.startsWith('player_')),coverage,updated_at},now);
test('unique ordered provider event matches inclusive 30-minute schedule window; clocks unchanged',()=>{
 for(const drift of [0,1,15,30,-1,-30]){
  const quote={...row,commence_time:at(60+drift)};
  assert.deepEqual(resolve([quote]).rows,[quote]);
 }
 assert.equal(resolve([{...row,commence_time:at(91)}]).rows.length,0);
 assert.equal(resolve([{...row,event:'Home @ Away'}]).rows.length,0);
 assert.equal(I.possibleCandidates({...row,event:'Home @ Away'},[game]).length,1);
});
test('ambiguity fails closed across ESPN events, provider ids, provider clocks and reused provider event',()=>{
 const second={...game,id:'124',start:at(90)};
 for(const result of [
   resolve([{...row,commence_time:at(75)}],[game,second]),
   resolve([row,{...row,provider_event_id:'other'}]),
   resolve([row,{...row,commence_time:at(61)}]),
   resolve([row,{...row,event:'Other @ Else'}]),
   resolve([{...row,provider_event_id:null}]),
 ]) {assert.equal(result.rows.length,0);assert.equal(result.ambiguous,true);}
 const next={...game,id:'125',start:at(7*24*60)};
 assert.equal(resolve([row],[game,next]).rows.length,1);
});
test('stale, started, unavailable and ambiguous exact coverage stays closed',()=>{
 assert.equal(resolve([row],[{...game,state:'in'}],{...game,state:'in'}).rows.length,0);
 assert.equal(resolve([{...row,bookmaker_updated:at(-1500)}]).rows.length,0);
 assert.equal(resolve([row],[game],game,[],at(-1500)).rows.length,0);
 assert.equal(resolve([row],[{...game,score_checked_at:at(-1500)}],{...game,score_checked_at:at(-1500)}).rows.length,0);
 const coverage=[{event_id:'123',event:'Away @ Home',commence_time:game.start,market:'h2h',provider:'The Odds API',status:'ambiguous_identity'},
  {event_id:'124',event:'Away @ Home',commence_time:game.start,market:'h2h',provider:'The Odds API',status:'available'}];
 const result=resolve([row],[game],game,coverage);
 assert.equal(result.rows.length,0);assert.equal(result.ambiguous,true);assert.deepEqual(result.coverage,[coverage[0]]);
 const empty=resolve([]);assert.equal(empty.rows.length,0);assert.equal(empty.ambiguous,false);
});

test('malformed player props, game rows and stale/final manual schedule fail closed',()=>{
 const invalid=[{...row,market:'player_rush_yds',player:'Runner',side:'Yes',line:null},{...row,side:'Wrong team'},
  {...row,market:'player_reception_yds',player:'Receiver',side:'Over',line:'49.5'}];
 assert.equal(resolve(invalid).rows.length,0);
 assert.equal(I.validQuote({...row,market:'player_rush_yds',player:'Runner',side:'Over',line:49.5}),true);
 assert.equal(I.manualScope({...game,score_checked_at:at(-1500)},now),false);
 assert.equal(I.manualScope({...game,state:'post'},now),false);
 assert.equal(I.manualScope({...game,state:'in'},now),true);
});

test('wrong feed array categories are withheld even when their market semantics are valid',()=>{
 const player={...row,market:'player_rush_yds',player:'Runner',side:'Over',line:49.5};
 assert.equal(I.resolve(game,[game],{status:'ok',markets:[row],game_markets:[player],updated_at:at(-2)},now).rows.length,0);
});
