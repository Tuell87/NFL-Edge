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
  const watchLabel=w=>w.name+' ('+w.team+') · '+markets[w.market].label+' · '+(w.side==='at-least'?w.line+'+':(w.side==='over'?'Over ':'Under ')+w.line);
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
    if(kind==='unavailable')return 'Stat not reported or unavailable; not treated as zero.';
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
  function readWatches(storage,key,game) {
    try {
      const saved=JSON.parse(storage?.getItem(key)||'[]');
      if(!Array.isArray(saved))return [];
      const seen=new Set();
      return saved.filter(w=>validWatch(w,game)&&!seen.has(signature(w))&&seen.add(signature(w))).slice(0,limit);
    } catch {return [];}
  }
  function freshRecord(record,now) {
    const d=record?.data,stamp=Date.parse(d?.checkedAt);
    return !!d && !record.stale && ['in','post'].includes(d.state) && Number.isFinite(stamp)
      && stamp<=now+30000 && (d.state==='post'||now-stamp<=120000);
  }
  function mount(root,game,storage) {
    const doc=root.ownerDocument, get=id=>root.querySelector('#'+id);
    const player=get('tracker-player'), market=get('tracker-market'), side=get('tracker-side'), line=get('tracker-line');
    const add=get('tracker-add'), form=get('tracker-form'), status=get('tracker-readout'), message=get('tracker-message'), list=get('tracker-list');
    const key='nfl-edge-prop-tracker-v1|'+String(game.id)+'|'+game.away.abbreviation+'|'+game.home.abbreviation;
    let watches=readWatches(storage,key,game), record=null, playerList=[], choicesSignature='';
    function el(tag,t){const e=doc.createElement(tag); e.textContent=t;return e;}
    function option(value,label){const e=el('option',label);e.value=value;return e;}
    function save(){try{storage?.setItem(key,JSON.stringify(watches));}catch{}}
    function render() {
      const data=record?.data, stamp=Date.parse(data?.checkedAt), stampText=Number.isFinite(stamp)?new Date(stamp).toLocaleString():'Check time unavailable';
      const now=Date.now();
      const fresh=freshRecord(record,now);
      const fs=summaryState(game,data);
      const detail=fs==='conflict'?'ESPN reports final; scores disagree':fs==='incomplete'?'ESPN reports final; final score incomplete':fs==='reported'?'Final ESPN summary (scoreboard final not confirmed)':data?.status;
      status.textContent=data?(fresh?'ESPN · '+detail+' · checked '+stampText:'Last ESPN report (not current) · '+stampText):'Waiting for reported players from ESPN.';
      // Never add a new watch from an expired or failed response, but retain previously saved watches as unavailable.
      playerList=fresh?options(record,game):[];
      const choiceSignature=JSON.stringify(playerList.map(p=>[playerKey(p),p.name]));
      player.disabled=!fresh;
      if(fresh && choiceSignature!==choicesSignature){
        const previous=player.value;
        player.replaceChildren(option('','Choose a reported player'),...playerList.map(p=>option(playerKey(p),p.name+' ('+p.team+')')));
        if(playerList.some(p=>playerKey(p)===previous))player.value=previous;
        choicesSignature=choiceSignature;
      }
      add.disabled=!playerList.length || watches.length>=limit;
      list.replaceChildren();
      if(!watches.length)list.append(el('li','No watchlines added yet.'));
      for(const w of watches){
        const result=reported(record,w,game,now);
        const item=el('li',''), title=el('strong',watchLabel(w)), info=el('p',describe(result,w));
        const remove=el('button','Remove');remove.type='button';remove.setAttribute('aria-label','Remove '+watchLabel(w));
        remove.addEventListener('click',()=>{watches=watches.filter(other=>signature(other)!==signature(w));save();render();message.textContent='Watchline removed.';player.focus();});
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
      if(!freshRecord(record,Date.now())){render();message.textContent='Wait for a current ESPN report before adding a watchline.';return;}
      const p=playerList.find(p=>playerKey(p)===player.value), target=parseLine(line.value,side.value);
      const w=p&&target!==null?{id:String(p.id),team:p.team,name:p.name,market:market.value,side:side.value,line:target}:null;
      if(!validWatch(w,game)){message.textContent='Choose a reported player and enter a valid line (whole or half; + milestones require whole numbers).';return;}
      if(watches.length>=limit){message.textContent='Remove a watchline before adding another (maximum 8).';return;}
      if(watches.some(other=>signature(other)===signature(w))){message.textContent='That exact watchline is already on the list.';return;}
      watches=[...watches,w];save();render();message.textContent='Watchline added.';line.value='';
    });
    return {update(next){record=next;root.hidden=false;render();}};
  }
  return {parseLine,reported,describe,options,readWatches,mount};
})();
if(typeof module!=='undefined'&&module.exports)module.exports=LivePropTracker;
