const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const home=fs.readFileSync('index.html','utf8');
const matchups=fs.readFileSync('matchups.html','utf8');
const players=fs.readFileSync('players.html','utf8');
const history=fs.readFileSync('history.html','utf8');
test('four mobile sections use accessible tab and panel semantics',()=>{
 for(const id of ['games','players','odds','more']){
  assert.match(home,new RegExp('role="tab" id="tab-'+id+'" aria-controls="panel-'+id+'"'));
  assert.match(home,new RegExp('role="tabpanel" id="panel-'+id+'" aria-labelledby="tab-'+id+'"'));
 }
 assert.equal((home.match(/role="tab" id=/g)||[]).length,4);
 assert.match(home,/overflow-x:auto/);
});
test('tab selection supports direct links, keyboard and hidden panels',()=>{
 assert.match(home,/location.hash.slice\(1\)/);
 assert.match(home,/ArrowRight/);
 assert.match(home,/ArrowLeft/);
 assert.match(home,/aria-selected/);
 assert.match(home,/panel.hidden=!active/);
});
test('homepage keeps all research and calculator destinations',()=>{
 for(const name of ['dashboard','odds','players','history','matchups','workbench','market','opponent-seasons','opponent-rolling','roster-quality','feed-integrity'])
  assert.ok(home.includes('href="./'+name+'.html"'),name);
});
test('game filters are interactive and do not create extra cards',()=>{
 for(const id of ['all','scheduled','live','final'])assert.match(home,new RegExp('data-filter="'+id+'"'));
 assert.match(home,/function renderGames\(/);
 assert.match(home,/aria-pressed/);
});
test('matchups are searchable, filtered, and expandable without injected HTML',()=>{
 assert.match(matchups,/id="search"/);
 assert.match(matchups,/id="market"/);
 assert.match(matchups,/id="quality"/);
 assert.match(matchups,/aria-expanded/);
 assert.match(matchups,/rows\.filter/);
 assert.doesNotMatch(matchups,/innerHTML\s*=/);
});
test('player and historical pages return to main navigation tabs',()=>{
 assert.match(players,/href="\.\/#players"/);
 assert.match(history,/href="\.\/#players"/);
});
test('recent player statistics provides all four section links in order',()=>{
 const nav=players.match(/<nav class="section-nav"[^>]*>([\s\S]*?)<\/nav>/);
 assert.ok(nav);
 const links=[...nav[1].matchAll(/href="\.\/#([^"]+)"/g)].map(match=>match[1]);
 const tabs=[...home.matchAll(/data-tab="([^"]+)"/g)].map(match=>match[1]);
 assert.deepEqual(links,tabs.map(tab=>tab==='more'?'research':tab));
 assert.match(nav[1],/href="\.\/#players" aria-current="true"/);
});
test('no browser-side API key or external scripts added',()=>{
 const html = (home+matchups).replace('<script src="./search-choices.js"></script>', '').replace('<script src="./live-scoreboard.js"></script>', '').replace('<script src="./live-game.js"></script>', '');
 assert.doesNotMatch(html,/api\.the-odds-api\.com|localStorage|<script[^>]+src=/);
});

test('matchup pagination can reach records beyond the old 60-row cap', async () => {
 const vm = require('node:vm');
 function element() {
  return {
   value: '', children: [], handlers: {},
   append(...children) { this.children.push(...children); },
   replaceChildren(...children) { this.children = children; },
   addEventListener(type, handler) { this.handlers[type] = handler; },
   setAttribute() {},
   focus() { this.focused = true; },
  };
 }
 const elements = Object.fromEntries(['list', 'search', 'market', 'quality', 'status', 'checked', 'pagination', 'previous', 'next', 'planner-handoff', 'planner-handoff-status', 'selected-game-status', 'selected-game-filter']
  .map(id => [id, element()]));
 elements['search-choice'] = Object.assign(element(), {dataset: {defaultLabel: 'All players and teams'}});
 Object.defineProperty(elements['search-choice'], 'options', {get() { return this.children; }});
 elements.search.select = () => {};
 elements.search.dispatchEvent = event => elements.search.handlers[event.type]();
 const now = new Date().toISOString(), start = new Date(Date.now()+3600000).toISOString();
 const records = Array.from({length: 65}, (_, i) => ({player: 'Player ' + i, market: 'Receiving',event_id:'123',game_start:start,team:'Team A',opponent:'Team B'}));
 await vm.runInNewContext(fs.readFileSync('search-choices.js', 'utf8') + '\n' + matchups.match(/<script>([\s\S]+)<\/script>/)[1], {
  URLSearchParams,location:{search:''},
  Option: function(text, value) { Object.assign(this, {text, value}); },
  Event: function(type) { this.type = type; },
  document: {createElement: element, getElementById: id => elements[id],addEventListener() {}},
  setInterval() {},
  fetch: async url => ({ok: true, json: async () => url.includes('matchups')?({status: 'ok', checked_at:now, matchups: records}):({status:'ok',checked_at:now,games:[{id:'123',start,state:'pre',away:{name:'Team A'},home:{name:'Team B'}}]})}),
 });
 assert.equal(elements.list.children.length, 20);
 for (let i = 0; i < 3; i++) elements.next.handlers.click();
 assert.equal(elements.status.textContent, 'Showing 61–65 of 65 matching records');
 assert.equal(elements.status.focused, true);
 assert.equal(elements.next.disabled, true);
 elements['search-choice'].value = 'name:Player 0';
 elements['search-choice'].onchange();
 assert.equal(elements.search.hidden, true);
 assert.equal(elements.status.textContent, 'Showing 1–1 of 1 matching records');
 elements['search-choice'].value = 'custom';
 elements['search-choice'].onchange();
 assert.equal(elements.search.hidden, false);
 assert.equal(elements.search.focused, true);
 elements.search.value = 'Player 0';
 elements.search.handlers.input();
 assert.equal(elements.status.textContent, 'Showing 1–1 of 1 matching records');
 assert.equal(elements.pagination.hidden, true);
});

test('Research keeps direct links to all legacy sections',()=>{
 for(const id of ['research','project','rewards']){
  assert.ok(home.includes('href="#'+id+'"'));
  assert.ok(home.includes('id="panel-'+id+'"'));
 }
 assert.match(home,/const primary=sub\?'more'/);
 assert.match(home,/hidden=id!==sub/);
});

test('all legacy primary mobile navigation bars use one ordered four-section route map',()=>{
 const pages=['compare','dashboard','evaluation','feed-integrity','history-quality','history','holdout','home-next','legacy-demo','market-audit','market','matchups','odds','opponent-evaluation','opponent-holdout','opponent-rolling','opponent-seasons','probabilities','roster-quality','game','workbench','scorecard'];
 for(const name of pages){
  const html=fs.readFileSync(name+'.html','utf8');
  assert.match(html,/href="\.\/mobile-navigation\.css"/,name);
  const nav=html.match(/<nav class="mobile-sections compact-sections"[^>]*>([\s\S]*?)<\/nav>/);
  assert.ok(nav,name);
  assert.deepEqual([...nav[1].matchAll(/href="\.\/#([^" ]+)"[^>]*>([^<]+)</g)].map(m=>[m[1],m[2]]),
   [['games','Games'],['players','Players'],['odds','Workbench'],['research','Research']],name);
  assert.equal((nav[1].match(/aria-current="true"/g)||[]).length,1,name);
 }
});
test('compact odds hub retains direct tools, original hashes and weekly-board paths',()=>{
 const primary=home.indexOf('Open Odds Workbench →');
 const advanced=home.indexOf('<summary><strong>More odds tools</strong></summary>');
 assert.ok(primary>0 && advanced>primary);
 const tools=home.slice(advanced,home.indexOf('</details>',advanced));
 for(const href of ['./odds.html','./workbench.html#advanced-calculator','./market.html','./market-audit.html','#rewards'])
  assert.ok(tools.includes(`href="${href}"`), href);
 assert.match(home,/href="\.\/\?view=weekly-td"/);
 assert.match(home,/id="td-workbench"/); assert.match(home,/id="weekly-td"/);
 for(const name of ['compare','evaluation','legacy-demo']){
  const html=fs.readFileSync(name+'.html','utf8');
  assert.ok(html.includes('href="./#games"'),name);
  assert.ok(!html.includes('href="./home-next.html"'),name);
 }
 assert.ok(fs.existsSync('home-next.html'));
 assert.match(fs.readFileSync('workbench.html','utf8'),/href="\.\/#rewards">Boost &amp; bonus calculator/);
});

test('Research is the only final tab and exposes five initially collapsed, grouped categories',()=>{
 const tab=home.match(/<button[^>]*id="tab-more"[^>]*>([^<]+)<\/button>/);
 assert.equal(tab?.[1],'Research');
 assert.equal((home.match(/role="tab" id=/g)||[]).length,4);
 const panel=home.slice(home.indexOf('id="panel-research"'),home.indexOf('id="panel-project"'));
 const groups={
  accuracy:['scorecard','probabilities','evaluation','holdout'],
  history:['players','history','compare'],
  matchups:['matchups','opponent-evaluation','opponent-holdout','opponent-rolling','opponent-seasons'],
  odds:['market','market-audit','odds'],
  quality:['feed-integrity','roster-quality','history-quality'],
 };
 assert.equal((panel.match(/class="panel research-group"/g)||[]).length,5);
 for(const [name,urls] of Object.entries(groups)){
  const start=panel.indexOf('id="research-'+name+'"');
  assert.ok(start>=0,name);
  const group=panel.slice(start,panel.indexOf('</details>',start));
  assert.ok(group.startsWith('id="research-'+name+'">'),name);
  for(const url of urls) assert.ok(group.includes('href="./'+url+'.html"'),url);
 }
});
test('old more and research hashes resolve to the same default research panel; support routes remain isolated',()=>{
 const vm=require('node:vm');
 const select=home.match(/function selectTab\(name,updateHash=true\)\{[\s\S]*?\n\}/)[0];
 const elems=new Map(), links=new Map();
 function element(){return {attrs:{},setAttribute(k,v){this.attrs[k]=v;},removeAttribute(k){delete this.attrs[k];}};}
 const get=id=>elems.get(id)||elems.set(id,element()).get(id);
 const location={hash:''}; const history={replaceState(_,unused,hash){location.hash=hash;}};
 const ctx={TAB_IDS:['games','players','odds','more'],MORE_IDS:['research','project','rewards'],$:get,location,history,document:{querySelector(s){return links.get(s)||links.set(s,element()).get(s);}}};
 vm.createContext(ctx);vm.runInContext(select,ctx);
 for(const name of ['more','research','project','rewards','games','players','odds','','bogus']){
  location.hash='#'+name;
  vm.runInContext('selectTab('+JSON.stringify(name)+',false)',ctx);
  const sub=name==='more'?'research':['research','project','rewards'].includes(name)?name:null;
  const primary=sub?'more':['players','odds'].includes(name)?name:'games';
  for(const id of ctx.TAB_IDS){
   assert.equal(get('panel-'+id).hidden,id!==primary,name+' '+id);
   assert.equal(get('tab-'+id).attrs['aria-selected'],String(id===primary),name+' '+id);
  }
  for(const id of ctx.MORE_IDS)assert.equal(get('panel-'+id).hidden,id!==sub,name+' '+id);
  assert.equal(location.hash,'#'+name,'direct legacy address preserved');
 }
 vm.runInContext('selectTab("more")',ctx);assert.equal(location.hash,'#research');
});
