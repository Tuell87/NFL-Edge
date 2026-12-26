const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync('workbench.html','utf8');
const fragment=source.slice(source.indexOf(' const score=(odds,goal)=>'),source.indexOf(' function candidates(){'));
const shortlist=vm.runInNewContext(fragment+';shortlist',{slipDecimal:p=>1+(p>0?p/100:100/-p)});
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
