/* Descriptive ESPN stat thresholds only. No sportsbook pricing, prediction or settlement. */
const LivePropTracker = (() => {
  const summaryState=typeof LiveGame!=='undefined'?LiveGame.finalSummaryState:require('./live-game.js').finalSummaryState;
  const markets=Object.freeze({
    rushYards:{label:'Rushing yards',unit:'yards'},recYards:{label:'Receiving yards',unit:'yards'},
    receptions:{label:'Receptions',unit:'receptions'},passYards:{label:'Passing yards',unit:'yards'},
    rushTD:{label:'Rushing touchdowns',unit:'TDs'},recTD:{label:'Receiving touchdowns',unit:'TDs'},
    passTD:{label:'Passing touchdowns',unit:'TD passes'}, carries:{label:'Rushing attempts',unit:'carries'},
    targets:{label:'Receiving targets',unit:'targets'},passAttempts:{label:'Passing attempts',unit:'attempts'},
    passCompletions:{label:'Passing completions',unit:'completions'}
  });
  const sides=['at-least','over','under'];
  const limit=8;
  function parseLine(input, side) {
    if(!sides.includes(side) || !/^(?:0|[1-9]\d{0,3})(?:\.[05])?$/.test(String(input).trim())) return null;
    const value=Number(input);
    return Number.isFinite(value) && value<=9999 && value>=0 && (side!=='at-least' || Number.isInteger(value)) ? value : null;
  }
  const playerKey=p=>p.team+'|'+p.id;
  function validPlayer(p,game) {
    return !!p && /^\d+$/.test(String(p.id)) && typeof p.name==='string' && !!p.name.trim()
      && p.name.length<=160 && [game.away?.abbreviation,game.home?.abbreviation].includes(p.team);
  }
  function validWatch(w,game) {
    return validPlayer(w,game) && Object.hasOwn(markets,w.market) && typeof w.line==='number'
      && parseLine(w.line,w.side)!==null;
  }
  const signature=w=>[playerKey(w),w.market,w.side,w.line].join('|');
  const displayKey=p=>p.team+'|'+p.name.trim().replace(/\s+/g,' ').toLowerCase();
  function ambiguousLabels(players){
    const byName=new Map();
    for(const p of players){
      const label=displayKey(p);
      if(!byName.has(label))byName.set(label,new Set());
      byName.get(label).add(String(p.id));
    }
    return new Set([...byName].filter(([,ids])=>ids.size>1).map(([label])=>label));
  }
  const playerLabel=(p,ambiguous)=>p.name+' ('+p.team+
    (p.disambiguate===true||ambiguous.has(displayKey(p))?', ESPN ID '+p.id:'')+')';
  const watchLabel=(w,ambiguous)=>playerLabel(w,ambiguous)+' · '+markets[w.market].label+' · '+(w.side==='at-least'?w.line+'+':(w.side==='over'?'Over ':'Under ')+w.line);
  function reported(record,watch,game,now=Date.now()) {
    if(!validWatch(watch,game)) return {kind:'unavailable',value:null};
    const data=record?.data;
    if(!data || !Array.isArray(data.players) || !['in','post'].includes(data.state)) return {kind:'unavailable',value:null};
    const matches=data.players.filter(p=>validPlayer(p,game)&&playerKey(p)===playerKey(watch));
    if(matches.length!==1) return {kind:'unavailable',value:null};
    const current=matches[0][watch.market];
    if(!Number.isSafeInteger(current) || (!watch.market.endsWith('Yards') && current<0)) return {kind:'unavailable',value:null};
    const stamp=Date.parse(data.checkedAt);
    if(record.stale || !Number.isFinite(stamp) || stamp>now+30000 || (data.state==='in' && now-stamp>120000)) return {kind:'stale',value:current};
    const finalState=summaryState(game,data),completeFinal=['agree','reported'].includes(finalState);
    if(data.state==='post'&&!completeFinal)return {kind:'pending-final',value:current};
    const min=watch.side==='at-least'?watch.line:Math.floor(watch.line)+1;
    const max=Math.ceil(watch.line)-1;
    const onLine=watch.side!=='at-least' && current===watch.line;
    const met=watch.side==='under'?current<=max:current>=min;
    return {kind:completeFinal?'final':'live',value:current,met,onLine,
      needed:watch.side==='under'?null:Math.max(0,min-current),
      room:watch.side==='under'?Math.max(0,max-current):null};
  }
  function describe(result,watch) {
    const {kind,value,met,onLine,needed,room}=result, unit=markets[watch.market]?.unit||'units';
    if(kind==='unavailable')return 'Stat not reported or unavailable; waiting for reported stats, not treated as zero.';
    if(kind==='stale')return 'Last reported: '+value+' '+unit+' · not current; threshold not evaluated.';
    if(kind==='pending-final')return 'Reported: '+value+' '+unit+' · final report incomplete or conflicting; no final comparison.';
    if(kind==='final')return 'Final ESPN report: '+value+' '+unit+' · '+(onLine?'Exactly on the line':met?'Threshold met':'Threshold not met')+'. Not sportsbook settlement.';
    if(watch.side==='under')return 'Reported: '+value+' '+unit+' · '+(onLine?'On the line now':met?room+' '+unit+' of room below the line':'Above the line now')+' · not final.';
    return 'Reported: '+value+' '+unit+' · '+(met?'Threshold reached so far':needed+' more '+unit+' to threshold')+' · not final.';
  }
  function options(record,game) {
    const players=record?.data?.players;
    if(!Array.isArray(players))return [];
    const counts=new Map();
    for(const p of players)if(validPlayer(p,game))counts.set(playerKey(p),(counts.get(playerKey(p))??0)+1);
    return players.filter(p=>validPlayer(p,game)&&counts.get(playerKey(p))===1)
      .sort((a,b)=>a.team.localeCompare(b.team)||a.name.localeCompare(b.name));
  }
  // Identity snapshot only: a roster listing is not active status or a forecast.
  function rosterOptions(snapshot,game,now=Date.now()) {
    const stamp=Date.parse(snapshot?.checked_at);
    if(!['ok','partial'].includes(snapshot?.status)||!Number.isFinite(stamp)||stamp>now+30000||now-stamp>86400000||!Array.isArray(snapshot.teams))return [];
    const teams=[game.away?.abbreviation,game.home?.abbreviation];
    const rows=[];
    for(const team of teams){
      const matches=snapshot.teams.filter(t=>t?.abbreviation===team);
      if(matches.length!==1||matches[0].status!=='listed'||!Array.isArray(matches[0].athletes))continue;
      for(const a of matches[0].athletes){
        const player={id:a?.player_id,team,name:a?.player};
        if(validPlayer(player,game))rows.push(player);
      }
    }
    const counts=new Map();
    for(const p of rows)counts.set(String(p.id),(counts.get(String(p.id))??0)+1);
    return rows.filter(p=>counts.get(String(p.id))===1)
      .sort((a,b)=>a.team.localeCompare(b.team)||a.name.localeCompare(b.name));
  }
  const gameKey=game=>'nfl-edge-prop-pins-v2|'+String(game.id)+'|'+game.away.abbreviation+'|'+game.home.abbreviation+'|';
  // Explicit adds/removes use one key per pin. Legacy imports use a separate
  // fallback key: any explicit record (including a removal tombstone) wins.
  // A late migration from a copied session cannot resurrect a removed pin.
  function pinStore(storage,game) {
    const prefix=gameKey(game), legacyPrefix=prefix+'legacy|', key=w=>prefix+signature(w);
    const legacyKey=w=>legacyPrefix+signature(w), volatile=new Map();
    let persistent=!!storage;
    function read(){
      if(persistent)try{
        const signatures=new Set(),next=new Map();
        for(let i=0;i<storage.length;i++){
          const k=storage.key(i);if(typeof k!=='string'||!k.startsWith(prefix))continue;
          signatures.add(k.startsWith(legacyPrefix)?k.slice(legacyPrefix.length):k.slice(prefix.length));
        }
        for(const sig of signatures){
          const canonical=prefix+sig, explicit=storage.getItem(canonical);
          const value=explicit!==null&&explicit!==undefined?explicit:storage.getItem(legacyPrefix+sig);
          try{const w=JSON.parse(value);if(validWatch(w,game)&&canonical===key(w))next.set(canonical,w);}catch{}
        }
        volatile.clear();for(const [k,w] of next)volatile.set(k,w);
      }catch{persistent=false;}
      return [...volatile.values()];
    }
    function write(k,value){
      if(!persistent)return false;
      try{
        storage.setItem(k,value);
        if(storage.getItem(k)!==value)throw Error('Storage verification failed');
        return true;
      }catch{persistent=false;return false;}
    }
    return {read,persistent:()=>persistent,save(w){
      read();write(key(w),JSON.stringify(w));volatile.set(key(w),w);
    },remove(w){
      read();write(key(w),JSON.stringify({removed:true}));
      volatile.delete(key(w));
    },importLegacy(w){
      read();
      if(!persistent){if(!volatile.has(key(w)))volatile.set(key(w),w);return false;}
      try{
        // A canonical record, even a tombstone, supersedes legacy state.
        const explicit=storage.getItem(key(w));
        if(explicit!==null&&explicit!==undefined){
          const parsed=JSON.parse(explicit);
          if(parsed?.removed===true||(validWatch(parsed,game)&&signature(parsed)===signature(w)))return true;
          throw Error('Conflicting stored record');
        }
        const existing=storage.getItem(legacyKey(w));
        if(existing!==null&&existing!==undefined){
          const parsed=JSON.parse(existing);
          if(validWatch(parsed,game)&&signature(parsed)===signature(w))return true;
        }
        if(write(legacyKey(w),JSON.stringify(w)))return true;
      }catch{persistent=false;}
      volatile.set(key(w),w);return false;
    },prefix};
  }
  function readWatches(storage,key,game) {
    try {
      const saved=JSON.parse(storage?.getItem(key)||'[]');
      if(!Array.isArray(saved))return [];
      const seen=new Set();
      return saved.filter(w=>validWatch(w,game)&&!seen.has(signature(w))&&seen.add(signature(w))).slice(0,limit);
    } catch {return [];}
  }
  function migrateLegacy(legacyStorage,key,game,store) {
    let rows;
    try {
      const value=legacyStorage?.getItem(key);
      if(value===undefined||value===null)return;
      rows=JSON.parse(value);
      if(!Array.isArray(rows))return;
    } catch {return;}
    let migrated=true;
    for(const w of rows){
      if(!validWatch(w,game)){migrated=false;continue;}
      if(!store.importLegacy(w))migrated=false;
    }
    if(migrated&&store.persistent())try{legacyStorage.removeItem(key);}catch{}
  }
  function freshRecord(record,now) {
    const d=record?.data,stamp=Date.parse(d?.checkedAt);
    return !!d && !record.stale && ['in','post'].includes(d.state) && Number.isFinite(stamp)
      && stamp<=now+30000 && (d.state==='post'||now-stamp<=120000);
  }
  function mount(root,game,storage,legacyStorage) {
    const doc=root.ownerDocument, get=id=>root.querySelector('#'+id);
    const player=get('tracker-player'), market=get('tracker-market'), side=get('tracker-side'), line=get('tracker-line');
    const add=get('tracker-add'), form=get('tracker-form'), status=get('tracker-readout'), message=get('tracker-message'), list=get('tracker-list');
    const key='nfl-edge-prop-tracker-v1|'+String(game.id)+'|'+game.away.abbreviation+'|'+game.home.abbreviation;
    const store=pinStore(storage,game);
    migrateLegacy(legacyStorage,key,game,store);
    let watches=store.read(), record=null, roster=null, playerList=[], choicesSignature='', ambiguous=new Set();
    function el(tag,t){const e=doc.createElement(tag); e.textContent=t;return e;}
    function option(value,label){const e=el('option',label);e.value=value;return e;}
    const storageNote=get('tracker-storage');
    function showStorage(){if(storageNote)storageNote.textContent=store.persistent()?'Saved on this browser for this game. Not synced across devices.':'Browser storage unavailable. Pins remain in this page only; reopening may lose changes.';}
    function pregame(now){return game.state==='pre' && Number.isFinite(Date.parse(game.start)) && Date.parse(game.start)>now && !record?.data?.state;}
    function waiting(w,now){return pregame(now)?'Pinned for kickoff · waiting for reported stats.':describe(reported(record,w,game,now),w);}
    function render() {
      const data=record?.data, stamp=Date.parse(data?.checkedAt), stampText=Number.isFinite(stamp)?new Date(stamp).toLocaleString():'Check time unavailable';
      watches=store.read();showStorage();
      const now=Date.now();
      const fresh=freshRecord(record,now);
      const fs=summaryState(game,data);
      const detail=fs==='conflict'?'ESPN reports final; scores disagree':fs==='incomplete'?'ESPN reports final; final score incomplete':fs==='reported'?'Final ESPN summary (scoreboard final not confirmed)':data?.status;
      status.textContent=data?(fresh?'ESPN · '+detail+' · checked '+stampText:'Last ESPN report (not current) · '+stampText):'Waiting for reported players from ESPN.';
      const before=pregame(now);
      // Roster identity is only used before kickoff; never a substitute for current reported stats.
      playerList=fresh?options(record,game):before?rosterOptions(roster,game,now):[];
      if(before)status.textContent=playerList.length?'Choose a roster-listed player. Game-day actives are not verified.':'Waiting for current roster identities; saved pins remain.';
      add.textContent=before?'Pin for kickoff':'Add watchline';
      ambiguous=ambiguousLabels([...playerList,...watches]);
      const choiceSignature=JSON.stringify([before,...playerList.map(p=>[playerKey(p),playerLabel(p,ambiguous)])]);
      player.disabled=!playerList.length;
      if(choiceSignature!==choicesSignature){
        const previous=player.value;
        player.replaceChildren(option('',before?'Choose roster-listed player':'Choose a reported player'),...playerList.map(p=>option(playerKey(p),playerLabel(p,ambiguous))));
        if(playerList.some(p=>playerKey(p)===previous))player.value=previous;
        choicesSignature=choiceSignature;
      }
      add.disabled=!playerList.length || watches.length>=limit;
      if(watches.length>limit)status.textContent+=' · More than 8 pins were saved across tabs; remove extras to add more.';
      list.replaceChildren();
      if(!watches.length)list.append(el('li','No watchlines added yet.'));
      for(const w of watches){
        const result=reported(record,w,game,now);
        const item=el('li',''), title=el('strong',watchLabel(w,ambiguous)), info=el('p',waiting(w,now));
        const remove=el('button','Remove');remove.type='button';remove.setAttribute('aria-label','Remove '+watchLabel(w,ambiguous));
        remove.addEventListener('click',()=>{store.remove(w);render();message.textContent='Watchline removed.';player.focus();});
        item.append(title,info);
        const target=w.side==='at-least'?w.line:Math.floor(w.line)+1;
        if(result.kind==='live' && w.side!=='under' && target>0){
          const meter=el('meter','');meter.min=0;meter.max=target;meter.value=Math.max(0,Math.min(target,result.value));
          meter.setAttribute('aria-label','Reported stat progress, not probability');
          item.append(meter);
        }
        item.append(remove);list.append(item);
      }
    }
    form.addEventListener('submit',event=>{
      event.preventDefault();
      render();
      if(!freshRecord(record,Date.now())&&!pregame(Date.now())){message.textContent='Wait for a current ESPN report before adding a watchline.';return;}
      const p=playerList.find(p=>playerKey(p)===player.value), target=parseLine(line.value,side.value);
      const w=p&&target!==null?{id:String(p.id),team:p.team,name:p.name,market:market.value,side:side.value,line:target,...(ambiguous.has(displayKey(p))?{disambiguate:true}:{})}:null;
      if(!validWatch(w,game)){message.textContent='Choose a listed or reported player and enter a valid line (whole or half; + milestones require whole numbers).';return;}
      if(watches.length>=limit){message.textContent='Remove a watchline before adding another (maximum 8).';return;}
      if(watches.some(other=>signature(other)===signature(w))){message.textContent='That exact watchline is already on the list.';return;}
      store.save(w);render();message.textContent=pregame(Date.now())?'Pinned for kickoff.':'Watchline added.';line.value='';
    });
    root.ownerDocument.defaultView?.addEventListener('storage',event=>{if(event.storageArea===storage&&(event.key===null||event.key.startsWith(store.prefix)))render();});
    root.hidden=false;render();
    return {update(next){record=next;render();},updateRoster(next){roster=next;render();}};
  }
  return {parseLine,reported,describe,options,rosterOptions,pinStore,readWatches,migrateLegacy,mount};
})();
if(typeof module!=='undefined'&&module.exports)module.exports=LivePropTracker;
