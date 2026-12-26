const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {load,normalize,label} = require('../live-scoreboard.js');
const kickoff = '2026-12-25T18:00Z';
const teams = ['CHI','GB'];
const entry = (id='401873141', state='post', abbreviations=teams) => ({
 id,date:kickoff, status:{type:{state,description:state==='post'?'Final':'Scheduled',completed:state==='post'}},
 competitions:[{competitors:abbreviations.map((abbreviation,i)=>({homeAway:i?'away':'home',team:{abbreviation,displayName:abbreviation},score:i?'19':'21'}))}]
});
const games = [{id:'401873141',start:kickoff,state:'pre',status:'Scheduled',
 home:{name:'Chicago Bears',abbreviation:'CHI',score:'0'},away:{name:'Green Bay Packers',abbreviation:'GB',score:'0'}},
 {id:'999',start:'2027-01-02T18:00Z',state:'pre',status:'Scheduled',home:{name:'A',abbreviation:'A'},away:{name:'B',abbreviation:'B'},schedule_week:'next'}];
const snapshot = {status:'ok',checked_at:'2026-12-25T13:42:38Z',games};
const fetcher = (live, published=snapshot) => async (url, opts) => {
 assert.equal(opts.credentials,'omit');
 assert.equal(opts.cache,'no-store');
 const data = url.startsWith('https://') ? live : published;
 if (data instanceof Error) throw data;
 return {ok:true,json:async()=>data};
};
test('Christmas final replaces old scheduled game, keeps next week labeled',async()=>{
 const r=await load(fetcher({events:[entry()]}));
 assert.equal(r.liveCount,1);
 assert.equal(r.games.length,2);
 assert.equal(r.games[0].state,'post');
 assert.deepEqual([r.games[0].home.score,r.games[0].away.score],['21','19']);
 assert.equal(r.games[0].score_source,'espn');
 assert.match(label(r.games[1],x=>x),/Published snapshot \(not live\)/);
});
test('outage retains final across repeated failures, not falsely current',async()=>{
 const r=await load(fetcher({events:[entry()]}));
 const fail=fetcher(new Error('offline'));
 const first=await load(fail,r.games), second=await load(fail,first.games);
 assert.equal(second.liveCount,0);
 assert.equal(second.games[0].state,'post');
 assert.equal(second.games[0].score_source,'last_espn');
 assert.match(label(second.games[0],x=>x),/not current/);
});
test('wrong game identity and state regression cannot replace a final',async()=>{
 const final=await load(fetcher({events:[entry()]}));
 const wrong=await load(fetcher({events:[entry('401873141','post',['DAL','NYG'])]}),final.games);
 const regress=await load(fetcher({events:[entry('401873141','pre')]}),final.games);
 for(const r of [wrong,regress]) {assert.equal(r.liveCount,0); assert.equal(r.games[0].state,'post');}
});
test('invalid response, duplicate id, missing score, and unconfirmed final rejected',()=>{
 assert.throws(()=>normalize({events:[]}));
 assert.throws(()=>normalize({events:[entry(),entry()]}));
 const invalid=entry(); invalid.competitions[0].competitors[0].score=null;
 assert.throws(()=>normalize({events:[invalid]}));
 const pending=entry(); pending.status.type.completed=false;
 assert.throws(()=>normalize({events:[pending]}));
});
test('valid live scoreboard works if published snapshot unavailable',async()=>{
 const result=await load(fetcher({events:[entry()]},new Error('missing')));
 assert.equal(result.games.length,1);
 assert.equal(result.games[0].state,'post');
});
test('both user entry points and deployed allowlist use the shared scoreboard',()=>{
 const index=fs.readFileSync('index.html','utf8'), detail=fs.readFileSync('game.html','utf8');
 for(const html of [index,detail]){
  assert.match(html,/<script src="\.\/live-scoreboard\.js"><\/script>/);
  assert.match(html,/LiveScoreboard\.load\(fetch/);
  assert.match(html,/LiveScoreboard\.label\(/);
 }
 assert.match(index,/setInterval\(refreshVisibleGames,60000\)/);
 assert.match(index,/visibilitychange/);
 assert.match(fs.readFileSync('.github/workflows/pages.yml','utf8'),/cp live-scoreboard\.js _site\/live-scoreboard\.js/);
});
test('home refresh updates displayed card and preserves final filter on outage',async()=>{
 const vm=require('node:vm');
 const home=fs.readFileSync('index.html','utf8');
 const code=home.slice(home.indexOf('function gameGroup('),home.indexOf('async function loadOdds()'));
 function node(tag,cls,text){return {tag,cls,textContent:text||'',children:[],append(...c){this.children.push(...c)},replaceChildren(...c){this.children=c},addEventListener(){},setAttribute(){}}}
 const elements=new Map();
 const $=id=>{if(!elements.has(id))elements.set(id,node('div'));return elements.get(id)};
 const context={$,node,document:{querySelectorAll:()=>[]},fmtDate:x=>x, LiveScoreboard:require('../live-scoreboard.js'),
  fetch:fetcher({events:[entry()]}),restoreGameReturn(){},renderAnytimeTd(){},gameFilter:'final',
  currentGames:[],tdScheduleReady:false,weeklyTdPage:false,Date,encodeURIComponent};
 vm.createContext(context);vm.runInContext(code,context);
 await vm.runInContext('loadGames()',context);
 const content=e=>[e.textContent,...e.children.flatMap(content)];
 assert.match(content($('games')).join(' '),/19 21 Final/);
 assert.equal($('refresh').disabled,false);
 context.fetch=fetcher(new Error('offline'));
 await vm.runInContext('loadGames()',context);
 assert.match(content($('games')).join(' '),/19 21 Final/);
 assert.match(content($('games')).join(' '),/not current/);
 assert.match($('games-status').textContent,/unavailable/);
});
