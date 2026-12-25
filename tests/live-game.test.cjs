const test=require('node:test'), assert=require('node:assert/strict'), fs=require('node:fs');
const {normalize,load,render}=require('../live-game.js');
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
 const make=(tag,cls,text='')=>({tag,cls,text,c:[],append(...children){this.c.push(...children)},replaceChildren(...children){this.c=children}});
 const root=make('div'); const flatten=node=>[node.text,...node.c.flatMap(flatten)].join(' ');
 render(root,{data:normalize(game,fixture()),stale:false},game,make,x=>x);
 let s=flatten(root);assert.match(s,/Runner · 6 reported opportunities/);assert.match(s,/Live sportsbook prices and remaining touchdown probability are not verified/);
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
 const make=(tag,cls,text='')=>({tag,cls,text,c:[],append(...children){this.c.push(...children)},replaceChildren(...children){this.c=children}});
 const elements=new Map(), $=id=>{if(!elements.has(id))elements.set(id,make('div'));return elements.get(id)};
 const live={...game,start:'2026-12-25T20:00Z',schedule_week:'current'}, final={...game,id:'999',state:'post',start:'2026-12-24T20:00Z',schedule_week:'current'};
 const context={currentGames:[final,live],tdScheduleReady:true,weeklyLive:new Map([[game.id,{data:normalize(game,fixture()),stale:false}]]),weeklyTdResults:{999:{touchdown_scorers:[]}},node:make,$,fmtDate:x=>x,LiveGame:{render},gameGroup:g=>({pre:'scheduled',in:'live',post:'final'})[g.state],Date,encodeURIComponent};
 vm.createContext(context);vm.runInContext(weekly+'\n'+renderer+'\nrenderWeeklyTd([])',context);
 const flatten=node=>[node.text,...node.c.flatMap(flatten)].join(' ');
 assert.match(flatten($('weekly-td-games').c[0]),/In-game usage leaders.*Runner · 6 reported opportunities/);
 assert.match(flatten($('weekly-td-games').c[1]),/No touchdowns scored/);
});
