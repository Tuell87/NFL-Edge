const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const source=fs.readFileSync('workbench.html','utf8');
const fragment=source.slice(source.indexOf(' function parseQuestion(input)'),source.indexOf(' function clear(message)',source.indexOf('const askEdge')));
const {parseQuestion,rank}=vm.runInNewContext(fragment+'\n({parseQuestion,rank})',{GameIdentity:require('../game-identity.js')});
const now=Date.parse('2026-12-27T17:30:00Z'),stamp=x=>new Date(now+x).toISOString();
const game=(id,start,state='pre',seen=0)=>({id,start:stamp(start),state,score_checked_at:stamp(seen),away:{name:'Away '+id},home:{name:'Home '+id}});
const a=game('11',1800000),b=game('22',21600000),c=game('33',86400000),d=game('44',-1800000,'in'),e=game('55',3600000,'pre',-1200000);
const row=(g,player,odds,extra={})=>({event:g.away.name+' @ '+g.home.name,commence_time:g.start,provider:'PropLine',provider_event_id:g.id,player,odds,market:'player_anytime_td',side:'Yes',line:null,bookmaker:'fanduel',bookmaker_updated:stamp(-600000),...extra});
const odds=rows=>({status:'ok',updated_at:stamp(-600000),markets:rows});
test('natural-language questions return only requested supported list sizes',()=>{
 assert.deepEqual(Array.from(parseQuestion('Who is most likely to score a touchdown today? Top three, top four, top five, and top six.').sizes),[3,4,5,6]);
 assert.deepEqual(Array.from(parseQuestion("Today’s top 5 anytime touchdown scorers").sizes),[5]);
 assert.deepEqual(Array.from(parseQuestion("Who is most likely to score an anytime TD today?").sizes),[3,4,5,6]);
 for(const q of ['top 3 scorers tomorrow','today top 8 TDs','today top 3 TDs without Dolphins','today top 3 TDs and sacks','today top 3 TDs each game','today top 3 TDs at +200','today top 3 TDs for Miami','live TD today','today top 3 receptions','top 3 today first TD',''])assert.equal(parseQuestion(q),null,q);
});
test('ordinary phrasing and typed voice-style questions retain exact supported scope',()=>{
 for(const q of [
  'Looking at the games that are going to be playing today, who is most likely to score a touchdown? Top three, top four, top five, and top six.',
  'Can you tell me who’s most likely to score a touchdown today? Top 3, 4, 5 and 6.',
  "If we're looking at the games that are going to be playing today, who am I most likely to happen? Touchdown scorers. Pick the most likely to happen. Top three, top four, top five, and top six",
  'Could you please tell me who\'s most likely to score an anytime TD today?'
 ]) assert.deepEqual(Array.from(parseQuestion(q).sizes),[3,4,5,6],q);
 for(const q of [
  'Looking at the games that are going to be playing today, top three TDs without Dolphins',
  'Looking at the games that are going to be playing today, top three first TD scorers',
  'Looking at the games that are going to be playing tomorrow, top three TD scorers',
  'Can you tell me who’s most likely to score a touchdown today live?',
  'Can you tell me who’s most likely to score a touchdown today for +200?',
  'Can you tell me who’s most likely to score a touchdown today in each game?',
  'Could you please tell me who’s most likely to get a sack today?',
  'Looking at the games that are going to be playing today after 4, top three touchdown scorers'
 ]) assert.equal(parseQuestion(q),null,q);
});
test('shortlist counts cannot be confused with touchdown counts, parlay legs or other numeric constraints',()=>{
 for(const [q,want] of [
  ['Top 2 anytime TD scorers today',[2]],
  ['Who is most likely to score a touchdown today? Top 3, 4, 5 and 6.',[3,4,5,6]],
  ['Top six, four and two anytime touchdown scorers today',[2,4,6]],
  ['Who is most likely to score an anytime touchdown today?',[3,4,5,6]],
  ['Top 3, top 3, and top 5 touchdown scorers today',[3,5]]
 ])assert.deepEqual(Array.from(parseQuestion(q).sizes),want,q);
 for(const q of [
  'Who is most likely to score two touchdowns today?',
  'Top 3 players to score two touchdowns today',
  'Top 3 players to score 2 touchdowns today',
  'Who will score 2 touchdowns today?',
  'Top 3 anytime TD scorers today with 2 touchdowns',
  'Top 3 legs anytime TD today',
  'Top 3 anytime touchdowns today 4',
  'Top 3.5 anytime TD scorers today',
  'Top 3-4 anytime TD scorers today',
  'Top 3+ anytime TD scorers today',
  'Top 3, 7 anytime TD scorers today',
  'Top 3 anytime TD scorers today with six picks'
 ])assert.equal(parseQuestion(q),null,q);
});
test('game ranking, subset and mixed scopes cannot become player shortlist counts',()=>{
 for(const [q,want] of [
  ['Top 3 anytime TD scorers today across all games',[3]],
  ["Top 3 anytime TD scorers across today's NFL slate",[3]],
  ["Top 3 anytime TD scorers from all of today's games",[3]],
  ['Who is most likely to score a touchdown today? Top 3, 4, 5 and 6 across all NFL games.',[3,4,5,6]],
  ['Top 3 players to score an anytime TD today',[3]]
 ])assert.deepEqual(Array.from(parseQuestion(q).sizes),want,q);
 for(const q of [
  'Who is most likely to score a TD in the top 3 games today?',
  'Top 3 games for anytime TD scorers today',
  "Top 3 of today's NFL games with anytime touchdown scorers",
  'Top 3 and top 4 games with TD scorers today',
  'Top 3 TD scorer picks from the top 2 games today',
  'Top 3 TD scorers in the game today',
  "Top 3 TD scorers in today's game",
  'Top 3 TD scorers for each game today',
  'Top 3 TD scorer picks from the best games today',
  "Top 3 of today's slate with TD scorers",
  'Top 3 games across all games today with TD scorers',
  'Top 3 TD scorers today across all games from top 2 games'
 ])assert.equal(parseQuestion(q),null,q);
});
test('only today Eastern, fresh unique upcoming schedule, exact FanDuel odds, no disputed or inactive candidates',()=>{
 const rows=[row(a,'A Runner',-200),row(a,'B Runner',-140),row(b,'C Runner',-150),row(c,'Tomorrow',-900),row(d,'Started',-800),row(e,'Stale game',-700),
 row(a,'Old quote',-600,{bookmaker_updated:stamp(-7200001)}),row(a,'Future quote',-600,{bookmaker_updated:stamp(300001)}),
 row(a,'Out',-500),row(a,'Doubtful',-500),row(a,'Questionable',-500),
 row(a,'Other book',-500,{bookmaker:'draftkings'}),row(a,'Contradictory book',-500,{bookmaker_title:'DraftKings'}),
 row(a,'No',-500,{side:'No'}),row(a,'Disputed',-500),row(a,'Disputed',-600),row(a,'A Runner',-900,{bookmaker_updated:stamp(-700000)})];
 const context={checked_at:stamp(-300000),games:{'11':{start:a.start,players:{out:{injury:'OUT'},doubtful:{injury:'DOUBTFUL'},questionable:{injury:'QUESTIONABLE'}}}}};
 const result=rank([a,b,c,d,e],odds(rows),context,now);
 assert.deepEqual(Array.from(result.players,p=>p.row.player),['A Runner','C Runner','B Runner']);
 assert.equal(result.upcoming,2);assert.equal(result.eligible,2);assert.equal(result.excluded,2);
 assert.equal(result.players[0].implied,2/3);
});
test('missing, stale price feed, schedule conflict, or absent provider identity cannot produce invented lists',()=>{
 assert.equal(rank([],odds([row(a,'A Runner',-200)]),{},now).players.length,0);
 assert.equal(rank([a,a],odds([row(a,'A Runner',-200)]),{},now).players.length,0);
 assert.equal(rank([a],{...odds([row(a,'A Runner',-200)]),updated_at:stamp(-7200001)}, {},now).players.length,0);
 assert.equal(rank([a],odds([row(a,'A Runner',-200,{provider_event_id:null})]),{},now).players.length,0);
});
test('ET evening game after UTC midnight qualifies, with no cross-slate or combined chance inference',()=>{
 const night=game('88',36000000); // 03:30 UTC tomorrow, still tonight in ET
 const result=rank([night],odds([row(night,'Night',-200)]),{},now);
 assert.equal(result.players.length,1);
 assert.match(source,/Not|not optimized parlays/);
 assert.match(source,/true hit probabilities and official active status are not verified/);
 assert.match(source,/Nothing was added to your selections/);
});

test('historical fallback requires explicit opt-in; never makes started games or prices over 24 hours eligible',()=>{
 const old={...odds([row(a,'Old snapshot runner',-200,{bookmaker_updated:stamp(-10800000)})]),updated_at:stamp(-10800000)};
 assert.equal(rank([a],old,{},now).players.length,0);
 assert.equal(rank([a],old,{},now,true).players.length,1);
 assert.equal(rank([a],{...old,updated_at:stamp(-86400001)}, {},now,true).players.length,0);
 assert.equal(rank([{...a,state:'in'}],old,{},now,true).players.length,0);
});

test('real Ask script clears populated results and historical fallback before rejecting game scope, without a fetch',async()=>{
 class Elem{
  constructor(){this.value='';this.hidden=true;this.children=[];this.handlers={};this.style={};}
  append(...children){this.children.push(...children);}
  replaceChildren(){this.children=[];}
  setAttribute(){}
  addEventListener(name,fn){this.handlers[name]=fn;}
 }
 const elements=new Map(),get=id=>{if(!elements.has(id))elements.set(id,new Elem());return elements.get(id);};
 const fixture=odds([row(a,'Current One',-200),row(b,'Current Two',-150),row(a,'Historical',-300,{bookmaker_updated:stamp(-10800000)})]);
 const before=source.indexOf('const askEdge = (() => {'),after=source.indexOf('</script>',before);
 let fetches=0,loads=0;
 const context={document:{getElementById:get,createElement:()=>new Elem()},window:{addEventListener(){}},setInterval(){},
  GameIdentity:require('../game-identity.js'),Date:class extends Date{static now(){return now;}},
  LiveScoreboard:{async load(){loads++;return {games:[a,b]};}},fetch:async path=>{
   fetches++;return {ok:true,json:async()=>path.includes('odds.json')?fixture:{}};
  },slipAmerican:String,quoteSource:()=>''};
 vm.runInNewContext(source.slice(before,after),context);
 const submit=async q=>{
  get('ask-question').value=q;
  get('ask-form').handlers.submit({preventDefault(){}});
  await new Promise(resolve=>setImmediate(resolve));
 };
 for(const q of ['Who is most likely to score a TD in the top 3 games today?', "Top 3 of today's NFL games with anytime touchdown scorers", 'Top 3 TD scorer picks from the top 2 games today']){
  await submit('Top 2 anytime TD scorers today across all games');
  assert.equal(get('ask-td-list').children.length,2);
  assert.equal(get('ask-td-list').hidden,false);
  assert.equal(get('ask-combinations').hidden,false);
  assert.equal(get('ask-historical').hidden,false);
  const prev=[fetches,loads];
  await submit(q);
  assert.deepEqual([fetches,loads],prev,q);
  assert.equal(get('ask-td-list').children.length,0);
  assert.equal(get('ask-combinations').children.length,0);
  assert.equal(get('ask-td-list').hidden,true);
  assert.equal(get('ask-combinations').hidden,true);
  assert.equal(get('ask-historical').hidden,true);
  assert.match(get('ask-status').textContent,/game subsets or game rankings/);
  get('ask-historical').handlers.click();
  assert.equal(get('ask-td-list').children.length,0);
  assert.deepEqual([fetches,loads],prev);
 }
});
