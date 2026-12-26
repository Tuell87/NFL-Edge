const test=require('node:test'), assert=require('node:assert/strict'), fs=require('node:fs');
const {parseLine,reported,describe,options,readWatches}=require('../live-prop-tracker.js');
const now=Date.parse('2026-12-25T20:00:00Z');
const game={id:'123',state:'in',home:{abbreviation:'KC'},away:{abbreviation:'MIN'}};
const player={id:'10',name:'A Runner',team:'KC',rushYards:42,recYards:-2,receptions:3,passTD:0};
const watch={id:'10',name:'A Runner',team:'KC',market:'rushYards',side:'at-least',line:60};
const fixture=(changes={})=>({stale:false,data:{state:'in',status:'Q2',checkedAt:new Date(now).toISOString(),players:[player],...changes}});
const result=(w=watch,r=fixture(),g=game)=>reported(r,w,g,now);
test('strict whole/half line parsing does not accept blank, exponents or unsupported increments',()=>{
 for(const v of ['', ' ', '1e2', '0x10', Infinity, 'Infinity', '-1', '23.4', '0001','10000',null,undefined])assert.equal(parseLine(v,'over'),null,String(v));
 assert.equal(parseLine('49.5','at-least'),null);
 assert.equal(parseLine('49.5','over'),49.5);
 assert.equal(parseLine('50','at-least'),50);
 assert.equal(parseLine(' 0 ','under'),0);
 assert.equal(parseLine('10','other'),null);
});
test('at-least, over and under compare exact reported count, with explicit on-line state',()=>{
 assert.deepEqual(result(),{kind:'live',value:42,met:false,onLine:false,needed:18,room:null});
 assert.equal(result({...watch,side:'over',line:42}).needed,1);
 assert.equal(result({...watch,side:'over',line:41.5}).met,true);
 assert.equal(result({...watch,side:'under',line:45.5}).room,3);
 assert.equal(result({...watch,side:'under',line:42}).onLine,true);
 assert.match(describe(result({...watch,side:'under',line:42}),{...watch,side:'under',line:42}),/On the line now.*not final/);
 assert.match(describe(result({...watch,line:40}),watch),/Threshold reached so far.*not final/);
});
test('negative reported yards and explicit zero valid; absent, nonintegral, or invalid values unavailable',()=>{
 assert.equal(result({...watch,market:'recYards',line:10}).needed,12);
 assert.equal(result({...watch,market:'passTD',line:1}).value,0);
 assert.equal(result({...watch,market:'passYards'}).kind,'unavailable');
 assert.equal(result({...watch,market:'rushTD'},fixture({players:[{...player,rushTD:-1}]})).kind,'unavailable');
 assert.equal(result(watch,fixture({players:[{...player,rushYards:42.1}]})).kind,'unavailable');
 assert.equal(result(watch,fixture({players:[{...player,rushYards:'42'}]})).kind,'unavailable');
});
test('player identity is exact team and id; duplicate matches, wrong team, same-name different-id not assumed',()=>{
 assert.equal(result(watch,fixture({players:[{...player,id:'11'}]})).kind,'unavailable');
 assert.equal(result(watch,fixture({players:[{...player,team:'MIN'}]})).kind,'unavailable');
 assert.equal(result(watch,fixture({players:[player,player]})).kind,'unavailable');
 assert.deepEqual(options(fixture({players:[player,player,{...player,id:'12',team:'MIN'}]}),game).map(p=>p.id),['12']);
});
test('stale, expired, future and unavailable snapshots suppress progress/threshold evaluation',()=>{
 assert.equal(result(watch,{...fixture(),stale:true}).kind,'stale');
 assert.equal(result(watch,fixture({checkedAt:new Date(now-120001).toISOString()})).kind,'stale');
 assert.equal(result(watch,fixture({checkedAt:new Date(now+30001).toISOString()})).kind,'stale');
 assert.equal(result(watch,fixture({checkedAt:'invalid'})).kind,'stale');
 assert.equal(result(watch,null).kind,'unavailable');
 assert.doesNotMatch(describe(result(watch,{...fixture(),stale:true}),watch),/18 more|met|reached/i);
});
test('final report comparison is not sportsbook settlement; partial or conflicting score blocks final comparison',()=>{
 const f=fixture({state:'post',homeScore:21,awayScore:17});
 assert.equal(result(watch,f).kind,'final');
 assert.match(describe(result(watch,f),watch),/Threshold not met.*Not sportsbook settlement/);
 const equal={...watch,side:'over',line:42};
 assert.match(describe(result(equal,f),equal),/Exactly on the line/);
 assert.equal(result(watch,fixture({state:'post',homeScore:21,awayScore:null})).kind,'pending-final');
 const conflict={...game,state:'post',home:{...game.home,score:19},away:{...game.away,score:17}};
 assert.equal(result(watch,f,conflict).kind,'pending-final');
 assert.equal(result(watch,{...f,stale:true}).kind,'stale');
});
test('saved watchlines validate schema and identity, deduplicate, cap and tolerate storage failure',()=>{
 const rows=[watch,watch,{...watch,team:'OTHER'},{...watch,market:'unknown'},{...watch,line:'60'},...Array.from({length:10},(_,i)=>({...watch,line:i+1}))];
 const storage={getItem:key=>JSON.stringify(rows)};
 const actual=readWatches(storage,'test',game);
 assert.equal(actual.length,8);assert.equal(actual[0].line,60);
 assert.equal(readWatches({getItem(){throw Error('blocked')}},'test',game).length,0);
 assert.equal(readWatches({getItem(){return 'null'}},'test',game).length,0);
});
test('tracker is integrated into game page and deployment with descriptive labels and no API requests',()=>{
 const page=fs.readFileSync('game.html','utf8'),workflow=fs.readFileSync('.github/workflows/pages.yml','utf8');
 assert.match(page,/<section id="prop-tracker".*hidden>/);
 assert.match(page,/livePropTracker\?\.update\(liveDetailRecord\)/);
 assert.match(page,/LivePropTracker.mount\(\$\('prop-tracker'\),game,trackerStorage,legacyTrackerStorage\)/);
 assert.match(workflow,/cp live-prop-tracker\.js _site\/live-prop-tracker\.js/);
 assert.doesNotMatch(fs.readFileSync('live-prop-tracker.js','utf8'),/\bfetch\(|innerHTML|the-odds-api/);
});

test('tracker DOM integration: add, persist, update, fail closed, final, remove',()=>{
 const {mount}=require('../live-prop-tracker.js');
 const make=tag=>({tag,value:'',textContent:'',children:[],attrs:{},handlers:{},append(...c){this.children.push(...c)},replaceChildren(...c){this.children=c},setAttribute(k,v){this.attrs[k]=v},addEventListener(k,v){this.handlers[k]=v},focus(){},});
 const ids=['tracker-player','tracker-market','tracker-side','tracker-line','tracker-add','tracker-form','tracker-readout','tracker-message','tracker-list'];
 const elements=Object.fromEntries(ids.map(id=>[id,make(id)]));
 const root={ownerDocument:{createElement:make},querySelector:q=>elements[q.slice(1)],hidden:true};
 const db=new Map(),storage={get length(){return db.size},key:i=>[...db.keys()][i],getItem:k=>db.get(k),setItem:(k,v)=>db.set(k,v),removeItem:k=>db.delete(k)};
 const render=mount(root,game,storage);
 const record={...fixture(),data:{...fixture().data,checkedAt:new Date().toISOString()}};
 render.update(record);
 assert.equal(root.hidden,false);assert.equal(elements['tracker-player'].children.length,2);
 elements['tracker-player'].value='KC|10';elements['tracker-market'].value='rushYards';elements['tracker-side'].value='at-least';elements['tracker-line'].value='60';
 const submit=()=>elements['tracker-form'].handlers.submit({preventDefault(){}});
 submit();
 const list=elements['tracker-list'],flatten=n=>[n.textContent,...n.children.flatMap(flatten)].join(' ');
 assert.match(flatten(list),/18 more yards to threshold/);
 assert.equal(list.children[0].children.find(c=>c.tag==='meter').value,42);
 elements['tracker-line'].value='60';submit();assert.match(elements['tracker-message'].textContent,/already/);assert.equal(list.children.length,1);
 const changed={...record,data:{...record.data,players:[{...player,rushYards:61}]}};
 const reopened=mount(root,game,storage);reopened.update(changed);assert.match(flatten(list),/61 yards.*reached so far/);
 reopened.update({...changed,stale:true});assert.match(flatten(list),/not current; threshold not evaluated/);assert.equal(elements['tracker-add'].disabled,true);
 assert.equal(list.children[0].children.some(c=>c.tag==='meter'),false);
 reopened.update({...changed,data:{...changed.data,state:'post',homeScore:21,awayScore:10}});
 assert.match(flatten(list),/Final ESPN report.*Threshold met.*Not sportsbook settlement/);
 list.children[0].children.find(c=>c.tag==='button').handlers.click();
 assert.match(flatten(list),/No watchlines added/);
 const another=mount(root,{...game,id:'other'},storage);another.update(record);assert.match(flatten(list),/No watchlines added/);
});

test('roster identities scoped to event teams, same names distinct, contradictory IDs withheld and stale unavailable',()=>{
 const {rosterOptions}=require('../live-prop-tracker.js');
 const r={status:'ok',checked_at:new Date(now).toISOString(),teams:[
 {abbreviation:'KC',status:'listed',athletes:[{player_id:'10',player:'Same'},{player_id:'12',player:'Conflict'}]},
 {abbreviation:'MIN',status:'listed',athletes:[{player_id:'11',player:'Same'},{player_id:'12',player:'Conflict'}]},
 {abbreviation:'LAC',status:'listed',athletes:[{player_id:'13',player:'Outside'}]}]};
 assert.deepEqual(rosterOptions(r,game,now).map(p=>p.id),['10','11']);
 assert.deepEqual(rosterOptions({...r,checked_at:new Date(now-86400001).toISOString()},game,now),[]);
 assert.deepEqual(rosterOptions({...r,checked_at:new Date(now+30001).toISOString()},game,now),[]);
 assert.deepEqual(rosterOptions(null,game,now),[]);
});
test('per-record persistence across two tabs and remove without overwriting; game isolation and storage failure',()=>{
 const {pinStore}=require('../live-prop-tracker.js');
 const db=new Map(),storage={get length(){return db.size},key:i=>[...db.keys()][i],getItem:k=>db.get(k),setItem:(k,v)=>db.set(k,v),removeItem:k=>db.delete(k)};
 const a=pinStore(storage,game),b=pinStore(storage,game),w2={...watch,id:'22',line:20};
 a.read();b.read();a.save(watch);b.save(w2);assert.equal(a.read().length,2);
 a.remove(watch);assert.deepEqual(pinStore(storage,game).read(),[w2]);
 assert.deepEqual(pinStore(storage,{...game,id:'124'}).read(),[]);
 const broken=pinStore({get length(){throw Error('blocked')}},game);
 broken.save(watch);assert.equal(broken.persistent(),false);assert.deepEqual(broken.read(),[watch]);
});
test('explicit zero, missing, wrong ID and correction never latch reached state',()=>{
 const w={...watch,market:'receptions',line:3};
 assert.equal(result(w,fixture({players:[]})).kind,'unavailable');
 assert.equal(result(w,fixture({players:[{...player,id:'11',receptions:4}]})).kind,'unavailable');
 assert.equal(result(w,fixture({players:[{...player,receptions:0}]})).needed,3);
 assert.equal(result(w).met,true);
 assert.equal(result(w,fixture({players:[{...player,receptions:2}]})).needed,1);
});

test('legacy migration never overrides explicit add or removal tombstones; verifies writes',()=>{
 const {pinStore}=require('../live-prop-tracker.js');
 const db=new Map(),storage={get length(){return db.size},key:i=>[...db.keys()][i],getItem:k=>db.has(k)?db.get(k):null,setItem:(k,v)=>db.set(k,v)};
 const a=pinStore(storage,game),b=pinStore(storage,game);
 assert.equal(a.importLegacy(watch),true);
 assert.deepEqual(b.read(),[watch]);
 b.remove(watch);assert.deepEqual(a.read(),[]);
 assert.equal(a.importLegacy(watch),true);assert.deepEqual(a.read(),[]);
 // Simulate a migration write after the explicit removal (separate key remains subordinate).
 const legacy=[...db.keys()].find(k=>k.includes('|legacy|'));
 storage.setItem(legacy,JSON.stringify(watch));assert.deepEqual(b.read(),[]);
 const newer={...watch,name:'New name'};
 a.save(newer);assert.equal(b.importLegacy(watch),true);
 assert.deepEqual(b.read(),[newer]);
 const silent={length:0,key:()=>null,getItem:()=>null,setItem(){}};
 const blocked=pinStore(silent,game);
 assert.equal(blocked.importLegacy(watch),false);
 assert.equal(blocked.persistent(),false);assert.deepEqual(blocked.read(),[watch]);
});

test('migration removes legacy session only after verified persistent writes and retains invalid/failed snapshots',()=>{
 const {pinStore,migrateLegacy}=require('../live-prop-tracker.js');
 const database=()=>{const db=new Map();return {get length(){return db.size},key:i=>[...db.keys()][i],getItem:k=>db.has(k)?db.get(k):null,setItem:(k,v)=>db.set(k,v),removeItem:k=>db.delete(k)};};
 const local=database(),session=database(),store=pinStore(local,game);
 session.setItem('old',JSON.stringify([watch]));
 migrateLegacy(session,'old',game,store);
 assert.equal(session.getItem('old'),null);
 assert.deepEqual(store.read(),[watch]);
 session.setItem('old',JSON.stringify([watch]));
 const failed=pinStore({length:0,key:()=>null,getItem:()=>null,setItem(){}},game);
 migrateLegacy(session,'old',game,failed);
 assert.notEqual(session.getItem('old'),null);assert.equal(failed.persistent(),false);
 session.setItem('old','not json');migrateLegacy(session,'old',game,store);
 assert.equal(session.getItem('old'),'not json');
});

test('same-team same-name player picker and pin labels stay disambiguated through kickoff and reopen',()=>{
 const {mount}=require('../live-prop-tracker.js');
 const make=tag=>({tag,value:'',textContent:'',children:[],attrs:{},handlers:{},append(...c){this.children.push(...c)},replaceChildren(...c){this.children=c},setAttribute(k,v){this.attrs[k]=v},addEventListener(k,v){this.handlers[k]=v},focus(){},});
 const ids=['tracker-player','tracker-market','tracker-side','tracker-line','tracker-add','tracker-form','tracker-readout','tracker-message','tracker-list'];
 const elements=Object.fromEntries(ids.map(id=>[id,make(id)]));
 const root={ownerDocument:{createElement:make},querySelector:q=>elements[q.slice(1)],hidden:true};
 const db=new Map(),storage={get length(){return db.size},key:i=>[...db.keys()][i],getItem:k=>db.has(k)?db.get(k):null,setItem:(k,v)=>db.set(k,v)};
 const pre={...game,state:'pre',start:new Date(Date.now()+60000).toISOString()};
 const roster={status:'ok',checked_at:new Date().toISOString(),teams:[
  {abbreviation:'KC',status:'listed',athletes:[{player_id:'10',player:'A Runner'},{player_id:'11',player:'A Runner'}]}
 ]};
 const tracker=mount(root,pre,storage);tracker.updateRoster(roster);
 assert.deepEqual(elements['tracker-player'].children.slice(1).map(o=>o.textContent),['A Runner (KC, ESPN ID 10)','A Runner (KC, ESPN ID 11)']);
 elements['tracker-player'].value='KC|11';elements['tracker-market'].value='receptions';elements['tracker-side'].value='at-least';elements['tracker-line'].value='3';
 elements['tracker-form'].handlers.submit({preventDefault(){}});
 const flatten=n=>[n.textContent,...n.children.flatMap(flatten)].join(' ');
 assert.match(flatten(elements['tracker-list']),/A Runner \(KC, ESPN ID 11\)/);
 const reopened=mount(root,game,storage);
 // Only the other identical-name player reports a stat; no name-only rebinding.
 reopened.update(fixture({checkedAt:new Date().toISOString(),players:[player]}));
 assert.match(flatten(elements['tracker-list']),/ESPN ID 11.*Stat not reported/);
 reopened.update(fixture({checkedAt:new Date().toISOString(),players:[{...player,id:'11',receptions:2}]}));
 assert.match(flatten(elements['tracker-list']),/ESPN ID 11.*Reported: 2 receptions/);
});
