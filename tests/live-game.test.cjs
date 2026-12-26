const test=require('node:test'), assert=require('node:assert/strict'), fs=require('node:fs');
const {normalize,load,render,finalScoreText,finalSummaryState}=require('../live-game.js');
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
  LiveGame:{async load(){calls++;return normalize(game,fixture())},render(){},finalSummaryState},showScore(){},showBoxScore(){},element(){},scheduled};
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
  LiveGame:{async load(){return samples[calls++]},render(){},finalSummaryState},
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

test('passing completion/attempt compound and separate counts remain distinct and contradictions stay unknown',()=>{
 const data=fixture(),pass=data.boxscore.players[0].statistics.find(g=>g.name==='passing');
 pass.keys=['completions/passingAttempts','passingYards','passingTouchdowns'];
 pass.athletes[0].stats=['7/12','88','1'];
 let p=normalize(game,data).players.find(p=>p.id==='3');
 assert.equal(p.passCompletions,7);assert.equal(p.passAttempts,12);assert.equal(p.passTD,1);
 pass.keys=['completions','passingAttempts','passingYards','passingTouchdowns'];pass.athletes[0].stats=['0','3','0','0'];
 p=normalize(game,data).players.find(p=>p.id==='3');assert.equal(p.passCompletions,0);assert.equal(p.passAttempts,3);
 pass.keys=['completions','completions/passingAttempts','passingYards'];pass.athletes[0].stats=['8','7/12','88'];
 p=normalize(game,data).players.find(p=>p.id==='3');assert.equal(p.passCompletions,undefined);assert.equal(p.passAttempts,undefined);assert.equal(p.passYards,88);
 pass.keys=['completions/passingAttempts','passingYards'];pass.athletes[0].stats=['12/7','88'];
 p=normalize(game,data).players.find(p=>p.id==='3');assert.equal(p.passAttempts,undefined);
});

test('game detail current stats are open, filter by category/name, retain controls through refresh and show unspecified counts as unknown',()=>{
 const make=(tag,cls='',text='')=>({tag,cls,text,c:[],attrs:{},handlers:{},value:'',append(...children){this.c.push(...children)},replaceChildren(...children){this.c=children},setAttribute(k,v){this.attrs[k]=v},addEventListener(k,v){this.handlers[k]=v},querySelector(q){return this.c.find(d=>d.tag==='details'&&d.attrs['data-live-game']);}});
 const root=make('div'),data=normalize(game,fixture()),flatten=node=>[node.text,...node.c.flatMap(flatten)].join(' ');
 const find=(node,cls)=>node.cls===cls?node:node.c.map(c=>find(c,cls)).find(Boolean);
 render(root,{data,stale:false},game,make,x=>x);
 assert.equal(root.querySelector().open,true);
 let list=find(root,'live-player-list');assert.match(flatten(list),/Other \(A\).*— receptions/);
 assert.match(flatten(list),/QB \(H\).*— completions.*88 pass yds/);
 const search=find(root,'live-player-search'),category=find(root,'live-player-category');
 search.value='RUNNER';search.handlers.input();assert.match(flatten(list),/Runner/);assert.doesNotMatch(flatten(list),/Receiver|Other|QB/);
 category.value='passing';category.handlers.change();assert.match(flatten(list),/No matching reported players/);
 render(root,{data,stale:false},game,make,x=>x);
 assert.equal(find(root,'live-player-search').value,'RUNNER');
 assert.equal(find(root,'live-player-category').value,'passing');
 const search2=find(root,'live-player-search');search2.value='';search2.handlers.input();
 assert.match(flatten(find(root,'live-player-list')),/QB/);
 const final={...data,state:'post',homeScore:21,awayScore:17};
 render(root,{data:final,stale:false},game,make,x=>x);
 assert.match(flatten(find(root,'live-player-list')),/QB/);
 assert.doesNotMatch(flatten(root),/In-game usage leaders/);
});

test('completed score disagreement keeps game polling and watchlines pending until the next agreeing summary',async()=>{
 const vm=require('node:vm'),page=fs.readFileSync('game.html','utf8'), tracker=require('../live-prop-tracker.js');
 const source=page.slice(page.indexOf('let liveDetailRecord'),page.indexOf('async function loadMatchup()'));
 const known={...game,state:'post',score_source:'espn',away:{...game.away,score:'10'},home:{...game.home,score:'14'}};
 const base=normalize(game,fixture()),samples=[
   {...base,state:'post',status:'Final',awayScore:10,homeScore:17},
   {...base,state:'post',status:'Final',awayScore:10,homeScore:14}
 ];
 const watch={id:'1',name:'Runner',team:'H',market:'rushYards',side:'at-least',line:20};
 let calls=0,boxes=0,score;
 const elems=new Map(),$=id=>{if(!elems.has(id))elems.set(id,{hidden:false});return elems.get(id)};
 const context={document:{hidden:false},Date,$,known,
  LiveGame:{async load(){return samples[calls++]},render(){},finalScoreText,finalSummaryState},
  showScore(g,final){score=[g.away.score,g.home.score,final]},showBoxScore(){boxes++},element(){}};
 vm.createContext(context);vm.runInContext(source,context);
 const refresh=()=>vm.runInContext('refreshLiveDetail(known)',context);
 await refresh();assert.deepEqual(score,[10,17,false]);assert.equal(boxes,0);
 assert.equal($('score-heading').textContent,'Final score discrepancy');
 assert.match($('game-status').textContent,/ESPN scoreboard: 10–14.*ESPN summary: 10–17.*checking again/);
 assert.equal(tracker.reported({data:samples[0],stale:false},watch,known).kind,'pending-final');
 await refresh();assert.deepEqual(score,[10,14,true]);assert.equal(boxes,1);
 assert.match($('game-status').textContent,/summary and scoreboard agree/);
 assert.equal(tracker.reported({data:samples[1],stale:false},watch,known).kind,'final');
 await refresh();assert.equal(calls,2);assert.equal(boxes,1);
 // A previous live scoreboard is not a conflicting final source; report one final summary without corroboration.
 const earlier={...known,state:'in'};
 assert.equal(finalSummaryState(earlier,samples[0]),'reported');
 assert.equal(finalSummaryState(known,samples[0]),'conflict');
 assert.equal(finalSummaryState(known,samples[1]),'agree');
 assert.equal(finalSummaryState(known,{...samples[1],homeScore:null}),'incomplete');
});

test('inconsistent count pairs fail closed without erasing unrelated yards, valid zeroes or unknowns',()=>{
 const data=fixture(), groups=data.boxscore.players[0].statistics;
 groups.find(g=>g.name==='rushing').athletes[0].stats=['1','-2','3'];
 groups.find(g=>g.name==='receiving').athletes[0].stats=['2','5','-3','1'];
 groups.find(g=>g.name==='receiving').athletes[1].stats=['0','0','0','0'];
 const pass=groups.find(g=>g.name==='passing');
 pass.keys=['completions/passingAttempts','passingYards','passingTouchdowns'];
 pass.athletes[0].stats=['1/3','20','4'];
 const players=normalize(game,data).players,p=players.find(p=>p.id==='1'),q=players.find(p=>p.id==='3'),r=players.find(p=>p.id==='2');
 assert.equal(p.carries,undefined);assert.equal(p.rushTD,undefined);assert.equal(p.rushYards,-2);
 assert.equal(p.targets,undefined);assert.equal(p.receptions,undefined);assert.equal(p.recYards,-3);
 assert.equal(q.passCompletions,undefined);assert.equal(q.passAttempts,undefined);assert.equal(q.passTD,undefined);assert.equal(q.passYards,20);
 assert.equal(r.targets,0);assert.equal(r.receptions,0);assert.equal(r.recTD,0);assert.equal(r.rushYards,undefined);
 const watch={id:'1',name:'Runner',team:'H',market:'receptions',side:'at-least',line:5};
 assert.equal(require('../live-prop-tracker.js').reported({data:{...normalize(game,data),players},stale:false},watch,game).kind,'unavailable');
});

test('game detail final-stat heading labels conflicting or unconfirmed score reports honestly',()=>{
 const make=(tag,cls,text='')=>({tag,cls,text,c:[],attrs:{},append(...children){this.c.push(...children)},replaceChildren(...children){this.c=children},setAttribute(k,v){this.attrs[k]=v},querySelector(){return this.c.find(d=>d.tag==='details'&&d.attrs['data-live-game']);}});
 const root=make('div'),flatten=node=>[node.text,...node.c.flatMap(flatten)].join(' ');
 const observed={...normalize(game,fixture()),state:'post',status:'Final',awayScore:10,homeScore:17};
 const known={...game,state:'post',away:{...game.away,score:'10'},home:{...game.home,score:'14'}};
 render(root,{data:observed,stale:false},known,make,x=>x);
 assert.match(flatten(root),/ESPN reports final; scores disagree/);
 assert.match(flatten(root),/Reported player stats \(final scores disagree\)/);
 assert.doesNotMatch(flatten(root),/Final player stats \(reported\)/);
 render(root,{data:observed,stale:false},game,make,x=>x);
 assert.match(flatten(root),/Final ESPN summary \(scoreboard final not confirmed\)/);
});
