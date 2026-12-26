const test=require('node:test'), assert=require('node:assert/strict'), fs=require('node:fs');
const {normalize,load,render,finalScoreText}=require('../live-game.js');
const game={id:'1234',state:'in',home:{name:'Home',abbreviation:'H'},away:{name:'Away',abbreviation:'A'}};
const team=(side,abbr)=>({homeAway:side,team:{abbreviation:abbr},score:'7'});
const athlete=(id,name,stats)=>({athlete:{id,displayName:name},stats});
const group=(name,keys,athletes)=>({name,keys,athletes});
function fixture(){return {header:{id:game.id,competitions:[{id:game.id,status:{type:{state:'in',detail:'12:01 - 2nd Quarter',completed:false}},competitors:[team('home','H'),team('away','A')]}]},
 boxscore:{players:[{team:{abbreviation:'H'},statistics:[
 group('rushing',['rushingAttempts','rushingYards','rushingTouchdowns'],[athlete('1','Runner',['4','22','1'])]),
 group('receiving',['receivingTargets','receptions','receivingYards','receivingTouchdowns'],[athlete('1','Runner',['2','1','-2','0']),athlete('2','Receiver',['5','3','44','0'])]),
 group('passing',['passingYards','passingTouchdowns'],[athlete('3','QB',['88','1'])])]},
 {team:{abbreviation:'A'},statistics:[group('receiving',['receivingTargets','receivingYards'],[athlete('4','Other',['3','20'])])]}]},
 scoringPlays:[{id:'a',scoringType:{name:'touchdown'},team:{abbreviation:'H'},text:'Runner 3 Yd Run (Kick)'},{id:'b',scoringType:{name:'field-goal'},team:{abbreviation:'A'},text:'Kicker 30 Yd Field Goal'}]};}
test('live summary combines reported carries and targets, not receptions or passing attempts',()=>{
 const d=normalize(game,fixture());
 assert.deepEqual(d.participation.map(p=>[p.name,p.opportunities]),[['Runner',6],['Receiver',5],['Other',3]]);
 assert.equal(d.players.find(p=>p.id==='1').recYards,-2);
 assert.equal(d.players.find(p=>p.id==='4').receptions,undefined);
 assert.equal(d.players.find(p=>p.id==='3').passTD,1);
 assert.equal(d.scorers[0].name,'Runner');assert.equal(d.scorers[0].count,1);
});
test('identity, teams, completed state and score source are validated',()=>{
 const d=fixture();d.header.id='987';assert.throws(()=>normalize(game,d));
 const e=fixture();e.header.competitions[0].competitors[0].team.abbreviation='X';assert.throws(()=>normalize(game,e));
 assert.throws(()=>normalize({...game,state:'post'},fixture()));
 const f=fixture();f.header.competitions[0].status.type.state='post';assert.throws(()=>normalize(game,f));
});
test('duplicate scoring IDs are counted once and missing scoring data is unknown',()=>{
 const d=fixture();d.scoringPlays.push(d.scoringPlays[0]);assert.equal(normalize(game,d).scorers[0].count,1);
 d.scoringPlays=null;assert.equal(normalize(game,d).scorers,null);
 d.scoringPlays=[];assert.deepEqual(normalize(game,d).scorers,[]);
});
test('duplicate athlete/category cannot duplicate usage opportunity',()=>{
 const d=fixture();d.boxscore.players[0].statistics[0].athletes.push(d.boxscore.players[0].statistics[0].athletes[0]);
 assert.throws(()=>normalize(game,d));
});
test('malformed stats are unavailable, not zero',()=>{
 const d=fixture();d.boxscore.players[0].statistics[0].athletes[0].stats=['bad',null,'0'];
 const p=normalize(game,d).players.find(p=>p.id==='1');
 assert.equal(p.carries,undefined);assert.equal(p.rushYards,undefined);
});
test('summary endpoint exact event, credential-free and no cache',async()=>{
 const d=await load(game,async(url,options)=>{assert.match(url,/summary\?event=1234$/);assert.equal(options.credentials,'omit');assert.equal(options.cache,'no-store');return{ok:true,json:async()=>fixture()};});
 assert.equal(d.scorers.length,1);
});
test('live UI separates usage from probabilities and stale from live',()=>{
 const make=(tag,cls,text='')=>({tag,cls,text,c:[],attrs:{},append(...children){this.c.push(...children)},replaceChildren(...children){this.c=children},setAttribute(k,v){this.attrs[k]=v},getAttribute(k){return this.attrs[k]},querySelector(){return this.c.find(d=>d.tag==='details'&&d.attrs['data-live-game'])},querySelectorAll(){return this.c.flatMap(d=>[...(d.tag==='details'&&d.open&&d.attrs['data-live-game']?[d]:[]),...d.querySelectorAll()])}});
 const root=make('div'); const flatten=node=>[node.text,...node.c.flatMap(flatten)].join(' ');
 render(root,{data:normalize(game,fixture()),stale:false},game,make,x=>x);
 let s=flatten(root);assert.match(s,/Runner · 6 reported opportunities/);assert.match(s,/Live sportsbook prices and remaining touchdown probability are not verified/);
 root.querySelector().open=true;
 render(root,{data:normalize(game,fixture()),stale:false},game,make,x=>x);
 assert.equal(root.querySelector().open,true);
 assert.match(s,/QB \(H\) · 88 pass yds · 1 pass TD/);
 render(root,{data:normalize(game,fixture()),stale:true},game,make,x=>x);assert.match(flatten(root),/not current/);
 render(root,{data:null,stale:true},game,make,x=>x);assert.match(flatten(root),/Live player data unavailable/);
});
test('weekly TD page and detail serve same in-game data with a bounded poll',()=>{
 const home=fs.readFileSync('index.html','utf8'), detail=fs.readFileSync('game.html','utf8');
 for(const page of [home,detail]){assert.match(page,/<script src="\.\/live-game\.js"><\/script>/); assert.match(page,/LiveGame\.load\(game\)/);}
 assert.match(home,/weeklyTdPage\|\|!\$\('panel-games'\)\.hidden/);
 assert.match(home,/games\.slice\(i,i\+4\)/);
 assert.doesNotMatch(home,/results appear after the game is final/);
 assert.match(fs.readFileSync('.github/workflows/pages.yml','utf8'),/cp live-game\.js _site\/live-game\.js/);
});
test('weekly screen ranks live games first, displays active stats without waiting for final',()=>{
 const vm=require('node:vm'),page=fs.readFileSync('index.html','utf8');
 const weekly=page.match(/function weeklyTdGames\([\s\S]+?\n}\n/)[0];
 const renderer=page.slice(page.indexOf('function renderWeeklyTd('),page.indexOf('function renderAnytimeTd('));
 const make=(tag,cls,text='')=>({tag,cls,text,c:[],attrs:{},append(...children){this.c.push(...children)},replaceChildren(...children){this.c=children},setAttribute(k,v){this.attrs[k]=v},getAttribute(k){return this.attrs[k]},querySelector(){return this.c.find(d=>d.tag==='details'&&d.attrs['data-live-game'])},querySelectorAll(){return this.c.flatMap(d=>[...(d.tag==='details'&&d.open&&d.attrs['data-live-game']?[d]:[]),...d.querySelectorAll()])}});
 const elements=new Map(), $=id=>{if(!elements.has(id))elements.set(id,make('div'));return elements.get(id)};
 const live={...game,start:'2026-12-25T20:00Z',schedule_week:'current'}, final={...game,id:'999',state:'post',start:'2026-12-24T20:00Z',schedule_week:'current'};
 const context={currentGames:[final,live],tdScheduleReady:true,weeklyLive:new Map([[game.id,{data:normalize(game,fixture()),stale:false}]]),weeklyTdResults:{999:{touchdown_scorers:[]}},node:make,$,fmtDate:x=>x,LiveGame:{render,finalScoreText},LiveScoreboard:require('../live-scoreboard.js'),gameGroup:g=>({pre:'scheduled',in:'live',post:'final'})[g.state],Date,encodeURIComponent};
 vm.createContext(context);vm.runInContext(weekly+'\n'+renderer+'\nrenderWeeklyTd([])',context);
 const flatten=node=>[node.text,...node.c.flatMap(flatten)].join(' ');
 assert.match(flatten($('weekly-td-games').c[0]),/In-game usage leaders.*Runner · 6 reported opportunities/);
 assert.match(flatten($('weekly-td-games').c[1]),/No touchdowns scored/);
 const disclosure=$('weekly-td-games').c[0].c.find(d=>d.cls==='live-game-detail').querySelector();disclosure.open=true;
 vm.runInContext('renderWeeklyTd([])',context);
 assert.equal($('weekly-td-games').c[0].c.find(d=>d.cls==='live-game-detail').querySelector().open,true);
 // One final readout, including when the two sources disagree.
 final.away.score='20';final.home.score='17';final.score_source='espn';
 const summary={...normalize(game,fixture()),state:'post',status:'Final',awayScore:21,homeScore:17};
 context.weeklyLive.set(final.id,{data:summary,stale:false});
 vm.runInContext('renderWeeklyTd([])',context);
 let score=flatten($('weekly-td-games').c[1]);
 assert.match(score,/Final score discrepancy.*ESPN scoreboard: 20–17.*ESPN summary: 21–17/);
 assert.equal((score.match(/21–17/g)||[]).length,1);
 summary.awayScore=20;vm.runInContext('renderWeeklyTd([])',context);
 score=flatten($('weekly-td-games').c[1]);assert.equal((score.match(/20–17/g)||[]).length,1);
 assert.match(score,/Final · 20–17/);
 final.away.score=null;vm.runInContext('renderWeeklyTd([])',context);
 assert.match(flatten($('weekly-td-games').c[1]),/Final · 20–17 · ESPN summary/);
 summary.awayScore=null;vm.runInContext('renderWeeklyTd([])',context);
 assert.match(flatten($('weekly-td-games').c[1]),/Final score incomplete/);

});

test('pregame detail installs timer before kickoff, transitions without reload, and hides old prices',async()=>{
 const page=fs.readFileSync('game.html','utf8'), vm=require('node:vm');
 const source=page.slice(page.indexOf('let liveDetailRecord'),page.indexOf('async function loadMatchup()'));
 const start='2026-12-25T22:00:00Z';let now=Date.parse(start)-60000, ticks, resume, calls=0;
 const elems=new Map(), $=id=>{if(!elems.has(id))elems.set(id,{hidden:false});return elems.get(id)};
 const scheduled={...game,state:'pre',start};
 const context={document:{hidden:false,addEventListener(name,fn){assert.equal(name,'visibilitychange');resume=fn}},setInterval(fn,ms){assert.equal(ms,60000);ticks=fn},
  Date:class extends Date{static now(){return now}}, $,
  LiveGame:{async load(){calls++;return normalize(game,fixture())},render(){}},showScore(){},showBoxScore(){},element(){},scheduled};
 vm.createContext(context);vm.runInContext(source+'\nstartLiveDetailPolling(scheduled)',context);
 assert.equal(calls,0);assert.equal($('pregame').hidden,false);
 now+=60000; ticks(); await new Promise(resolve=>setImmediate(resolve));
 assert.equal(calls,1);assert.equal($('pregame').hidden,true);assert.equal($('live-game-stats').hidden,false);
 assert.match($('game-status').textContent,/12:01/);
 context.document.hidden=true;resume();assert.equal(calls,1);
 context.document.hidden=false;resume();await new Promise(resolve=>setImmediate(resolve));assert.equal(calls,2);
 assert.match(page,/else startLiveDetailPolling\(game\);/);
 assert.match(page,/startLiveDetailPolling\(game\);\n  if \(!Number.isFinite/);
});

test('partial completed score updates the headline, retries, rejects regression, then settles on the full final',async()=>{
 const page=fs.readFileSync('game.html','utf8'), vm=require('node:vm');
 const source=page.slice(page.indexOf('let liveDetailRecord'),page.indexOf('async function loadMatchup()'));
 const base=normalize(game,fixture());
 const samples=[
  {...base,status:'Q4',awayScore:21,homeScore:13},
  {...base,state:'post',status:'Final',awayScore:21,homeScore:null},
  {...base,status:'Q4',awayScore:21,homeScore:13},
  {...base,state:'post',status:'Final',awayScore:21,homeScore:19}
 ];
 let calls=0,boxes=0,score;
 const elems=new Map(), $=id=>{if(!elems.has(id))elems.set(id,{hidden:false});return elems.get(id)};
 const context={document:{hidden:false},Date,$,game,
  LiveGame:{async load(){return samples[calls++]},render(){}},
  showScore(g,final){score=[g.away.score,g.home.score,final]},showBoxScore(){boxes++},element(){}};
 vm.createContext(context);vm.runInContext(source,context);
 const refresh=()=>vm.runInContext('refreshLiveDetail(game)',context);
 await refresh();assert.deepEqual(score,[21,13,false]);
 await refresh();assert.deepEqual(score,[21,null,false]);assert.match($('game-status').textContent,/Final score incomplete/);
 assert.equal($('score-heading').textContent,'Final score pending');assert.equal(boxes,0);
 await refresh();assert.deepEqual(score,[21,null,false]);assert.equal(boxes,0);
 await refresh();assert.deepEqual(score,[21,19,true]);assert.doesNotMatch($('game-status').textContent,/incomplete/);assert.equal(boxes,1);
 await refresh();assert.equal(calls,4);assert.equal(boxes,1);
});

test('weekly board retries partial final score until complete even with a published scorer list',async()=>{
 const vm=require('node:vm'),page=fs.readFileSync('index.html','utf8');
 const source=page.slice(page.indexOf('let weeklyTdResults'),page.indexOf('function renderWeeklyTd'));
 const scheduled={...game,schedule_week:'current',state:'in'};
 const base=normalize(game,fixture());
 let calls=0;
 const context={weeklyTdPage:true,document:{hidden:false},currentGames:[scheduled],renderAnytimeTd(){},game,
  LiveGame:{async load(){calls++;return {...base,state:'post',status:'Final',homeScore:calls===1?null:19,awayScore:21}}}};
 vm.createContext(context);vm.runInContext(source+'\nweeklyTdResults={1234:{touchdown_scorers:[]}}',context);
 const refresh=()=>vm.runInContext('refreshWeeklyStats()',context);
 await refresh();assert.equal(calls,1);
 scheduled.state='post';
 await refresh();assert.equal(calls,2);
 await refresh();assert.equal(calls,2);
 scheduled.home={...scheduled.home,score:'17'};scheduled.away={...scheduled.away,score:'21'};
 await refresh();assert.equal(calls,3);
 scheduled.home.score='19';await refresh();assert.equal(calls,3);
});
