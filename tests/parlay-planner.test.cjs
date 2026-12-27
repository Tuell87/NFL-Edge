const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync('workbench.html','utf8');
const fragment=source.slice(source.indexOf(' const score=(odds,goal)=>'),source.indexOf(' function candidates(){'));
const {shortlist,parseHandoff,reconcileHandoff,bookKey,filterBook,bookSummary}=vm.runInNewContext(fragment+';({shortlist,parseHandoff,reconcileHandoff,bookKey,filterBook,bookSummary})',{slipDecimal:p=>1+(p>0?p/100:100/-p),GameIdentity:require('../game-identity.js')});
const g=(id,prices)=>prices.map((odds,i)=>({row:{odds},game:{id},key:id+'-'+i}));
test('price-only shortlist ranks within each distinct game, then across games',()=>{
 const groups=[g('a',[-200,300]),g('b',[-110,200]),g('c',[-150,150])];
 const keys=(goal)=>Array.from(shortlist(groups,2,goal),x=>x.key);
 assert.deepEqual(keys('short'),['a-0','c-0']);
 assert.deepEqual(keys('long'),['a-1','b-1']);
 assert.deepEqual(keys('even'),['b-0','c-0']);
});
test('joint chance and combined payout objectives fail closed; insufficient prices never reduce leg count',()=>{
 const groups=[g('a',[100,200]),[],g('b',[300])];
 for(const goal of ['chance','payout','unknown'])assert.equal(shortlist(groups,2,goal),null);
 for(const count of [1,3,6,7,2.5])assert.equal(shortlist(groups,count,'short'),null);
 assert.equal(shortlist(groups,2,'short').length,2);
 assert.equal(shortlist([g('a',[100]),g('a',[300])],2,'long'),null);
});
test('planner requires explicit button, verified current schedule and price checks, no inferred joint quote',()=>{
 assert.match(source,/id="planner-use" hidden/);
 assert.match(source,/if\(slip.length\).*nothing was changed/);
 assert.match(source,/boundQuoteCurrent\(item.row,item.game,Date.now\(\)\)/);
 assert.match(source,/No predicted chance or combined quote was inferred/);
});

test('handoff reconciles exact IDs and times only; changed, missing, duplicate, started and stale games withheld',()=>{
 const now=Date.parse('2026-12-26T12:00:00Z'),kickoff=now+3600000;
 const game=(id,start=kickoff,state='pre',checked=now)=>({id,start:new Date(start).toISOString(),state,score_checked_at:new Date(checked).toISOString(),away:{name:'A'},home:{name:'B'}});
 const rows=parseHandoff(JSON.stringify(['1','2','3','4','5','6','7','8'].map(id=>[id,kickoff,'A','B'])));
 const result=reconcileHandoff(rows,[game('1'),game('2',kickoff+1),game('4'),game('4'),game('5',kickoff,'in'),game('6',kickoff,'pre',now-90000000),game('7'),{...game('8'),away:{name:'Corrected Team'}}],now);
 assert.deepEqual(Array.from(result.accepted,x=>x.id),['1','7']);
 assert.match(result.unavailable.join(' '),/2: kickoff changed.*3: missing.*4: ambiguous.*5: started.*6: started.*8: ordered teams changed/);
 assert.equal(parseHandoff('[["1",2],["1",3]]'),null);
 assert.equal(parseHandoff('[["a",2]]'),null);
 assert.equal(parseHandoff('[["1",2]]'),null);
 assert.equal(parseHandoff('[["1",2,"A","B"],["1",3,"C","D"]]'),null);
 assert.equal(parseHandoff('[]').length,0);
});
test('sportsbook eligibility uses bookmaker, not provider; complete single-book shortlist and unknown exclusion',()=>{
 const item=(id,odds,book,provider)=>({game:{id},row:{odds,bookmaker:book,provider},key:id+odds});
 const groups=[[item('a',300,'Fan Duel','PropLine'),item('a',-120,'draftkings','The Odds API')],
 [item('b',250,'DraftKings','PropLine'),item('b',100,'fanduel','The Odds API')],[item('c',400,undefined,'PropLine')]];
 assert.equal(bookKey(groups[0][0].row),'fanduel');
 assert.equal(bookKey(groups[2][0].row),'');
 assert.equal(bookSummary(shortlist(groups,2,'long')),'Mixed sportsbooks (includes unknown)');
 assert.equal(bookSummary(shortlist(filterBook(groups,'fanduel'),2,'long')),'Single sportsbook: FanDuel');
 assert.equal(shortlist(filterBook(groups,'fanduel'),3,'long'),null);
 assert.equal(bookSummary([groups[2][0]]),'Unknown sportsbook; same-book eligibility unverified');
});

test('conflicting sportsbook identities excluded even in any-book mode',()=>{
 const conflict={game:{id:'b'},row:{odds:400,bookmaker:'draftkings',bookmaker_title:'FanDuel',provider:'PropLine'},key:'b'};
 const alias={game:{id:'a'},row:{odds:200,bookmaker:'DraftKings',bookmaker_title:'Draft Kings Sportsbook'},key:'a'};
 assert.equal(bookKey(conflict.row),'');
 assert.equal(bookKey(alias.row),'draftkings');
 assert.equal(filterBook([[conflict],[alias]],'')[0].length,0);
 assert.equal(filterBook([[conflict],[alias]],'draftkings')[0].length,0);
});

test('sportsbook picker reflects only eligible snapshot coverage and preserves unavailable named selection',()=>{
 const refresh=source.slice(source.indexOf(' function refreshBooks(){'),source.indexOf(' function refresh(){',source.indexOf(' function refreshBooks(){')));
 let items=[];
 class Option{constructor(text,value){this.textContent=text;this.value=value;}}
 const picker={value:'',options:[],get selectedOptions(){return this.options.filter(x=>x.value===this.value)},replaceChildren(...children){this.options=children;this.value=children[0].value},add(option){this.options.push(option)}};
 const refreshBooks=vm.runInNewContext(fragment+refresh+';refreshBooks',{Option,get:()=>picker,candidates:()=>[items]});
 const set=(...books)=>{items=books.map(bookmaker=>({row:{bookmaker}}));refreshBooks();return picker.options[0].textContent};
 assert.equal(set(),'No eligible prices for selected games and market');
 assert.equal(set('FanDuel'),'FanDuel only in this selection');
 picker.value='fanduel';
 assert.equal(set('DraftKings'),'DraftKings only in this selection');
 assert.equal(picker.value,'fanduel');
 assert.equal(picker.selectedOptions[0].textContent,'FanDuel · no eligible quotes');
 assert.equal(set('FanDuel','DraftKings'),'Any sportsbook (may mix)');
 assert.equal(picker.selectedOptions[0].textContent,'FanDuel');
 assert.equal(set('FanDuel',undefined),'Any sportsbook (includes unknown)');
 assert.equal(set(undefined),'Unknown sportsbook only');
 assert.equal(picker.value,'fanduel');
 assert.equal(set(),'No eligible prices for selected games and market');
 assert.equal(picker.selectedOptions[0].textContent,'FanDuel · no eligible quotes');
});

test('planner return link explicitly describes original matchup scope',()=>{
 assert.match(source,/id="planner-back" hidden>Back to original matchups<\/a>/);
 assert.match(source,/back\.href=.*encodeURIComponent\(rawHandoff\)/);
});
