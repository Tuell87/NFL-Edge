/* Credential-free, descriptive in-game ESPN stats. No sportsbook odds or probability inference. */
const LiveGame = (() => {
  const endpoint = 'https://site.api.espn.com/apis/site/v2/sports/football/nfl/summary?event=';
  const numeric = value => {
    if (typeof value !== 'string' && typeof value !== 'number') return null;
    if (!/^-?\d+$/.test(String(value))) return null;
    const n = Number(value);
    return Number.isSafeInteger(n) ? n : null;
  };
  function passingCounts(group,row) {
    const field=name=>{
      const i=group.keys.indexOf(name);
      return i>=0 && group.keys.lastIndexOf(name)===i ? row.stats[i] : undefined;
    };
    const count=x=>{const n=numeric(x);return n!==null&&n>=0?n:null;};
    let completions=count(field('completions')),attempts=count(field('passingAttempts'));
    const combined=field('completions/passingAttempts');
    // ESPN passes completion/attempt as a compound count in some summaries.
    // Accept only exact integer pairs or explicit separate source keys.
    const match=typeof combined==='string'?combined.match(/^(\d+)\/(\d+)$/):null;
    if(match){
      const c=count(match[1]),a=count(match[2]);
      if(c===null||a===null||c>a||(completions!==null&&completions!==c)||(attempts!==null&&attempts!==a))return {};
      completions=c;attempts=a;
    }
    if(completions!==null&&attempts!==null&&completions>attempts)return {};
    return {...(completions!==null?{passCompletions:completions}:{}),...(attempts!==null?{passAttempts:attempts}:{})};
  }
  function normalize(game, data) {
    const header = data?.header;
    const comp = Array.isArray(header?.competitions) && header.competitions.length === 1 ? header.competitions[0] : null;
    if (String(header?.id) !== String(game.id) || !comp || String(comp.id) !== String(game.id))
      throw Error('Wrong game identity');
    const competitors = comp.competitors;
    const exact = side => {
      const found = Array.isArray(competitors) ? competitors.filter(c => c?.homeAway === side) : [];
      return found.length === 1 && found[0].team?.abbreviation === game[side]?.abbreviation ? found[0] : null;
    };
    const home = exact('home'), away = exact('away');
    const type = comp.status?.type;
    if (!home || !away || !['in','post'].includes(type?.state) || (type.state === 'post' && type.completed !== true)
      || (game.state === 'post' && type.state !== 'post')) throw Error('Game status or team mismatch');
    const teams = new Set([home.team.abbreviation,away.team.abbreviation]);
    if (teams.size !== 2) throw Error('Invalid teams');
    const players = new Map(), duplicates = new Set();
    const fields = {
      rushing: {rushingAttempts:'carries',rushingYards:'rushYards',rushingTouchdowns:'rushTD'},
      receiving: {receptions:'receptions',receivingYards:'recYards',receivingTargets:'targets',receivingTouchdowns:'recTD'},
      passing: {passingYards:'passYards',passingTouchdowns:'passTD'}
    };
    if (Array.isArray(data.boxscore?.players)) for (const teamRow of data.boxscore.players) {
      const team = teamRow?.team?.abbreviation;
      if (!teams.has(team) || !Array.isArray(teamRow.statistics)) continue;
      for (const group of teamRow.statistics) {
        const mapping = fields[group?.name];
        if (!mapping || !Array.isArray(group.keys) || !Array.isArray(group.athletes)) continue;
        for (const row of group.athletes) {
          const id = String(row?.athlete?.id ?? ''), name = row?.athlete?.displayName;
          if (!/^\d+$/.test(id) || typeof name !== 'string' || !name.trim() || !Array.isArray(row.stats)) continue;
          const key = team+'|'+id, unique = key+'|'+group.name;
          if (duplicates.has(unique)) throw Error('Duplicate player stat identity');
          duplicates.add(unique);
          const p = players.get(key) || {id,name,team};
          for (const [source,target] of Object.entries(mapping)) {
            const i = group.keys.indexOf(source);
            if (i < 0 || group.keys.lastIndexOf(source) !== i) continue;
            const value = numeric(row.stats[i]);
            if (value !== null && (target.endsWith('Yards') || value >= 0)) p[target] = value;
          }
          if(group.name==='passing')Object.assign(p,passingCounts(group,row));
          players.set(key,p);
        }
      }
    }
    // Exact reported counts must be internally possible. Detect all conflicting pairs
    // before deleting either field; retain unrelated stats and explicit valid zeroes.
    const pairs=[['receptions','targets'],['recTD','receptions'],['recTD','targets'],
      ['rushTD','carries'],['passTD','passCompletions'],['passTD','passAttempts']];
    for(const p of players.values()){
      const invalid=new Set();
      for(const [child,parent] of pairs){
        if(Number.isSafeInteger(p[child])&&Number.isSafeInteger(p[parent])&&p[child]>p[parent]){
          invalid.add(child);invalid.add(parent);
        }
      }
      for(const field of invalid)delete p[field];
    }
    const participation = [...players.values()].filter(p => Number.isInteger(p.carries) || Number.isInteger(p.targets))
      .map(p => ({...p,opportunities:(p.carries ?? 0)+(p.targets ?? 0)}))
      .filter(p => p.opportunities > 0)
      .sort((a,b) => b.opportunities-a.opportunities || a.name.localeCompare(b.name));
    let scorers = null;
    if (Array.isArray(data.scoringPlays)) {
      const td = new Map(), seen = new Set();
      let malformed = false;
      for (const play of data.scoringPlays) {
        if (!play || typeof play !== 'object' || typeof play.scoringType?.name !== 'string') {malformed = true; break;}
        if (play.scoringType.name !== 'touchdown') continue;
        const id = String(play.id ?? ''), team = play.team?.abbreviation;
        if (!id || !teams.has(team) || typeof play.text !== 'string' || !play.text.trim()) {malformed = true;break;}
        if (seen.has(id)) continue;
        seen.add(id);
        const description = play.text.split(' (')[0].trim();
        const match = description.match(/^(.+?)\s+(?:-?\d+\s+Y(?:d|ards?)\b|Fumble Recovery\b)/i);
        const name = match ? match[1] : description;
        const key = team+'|'+name;
        const previous = td.get(key) || {name,team,count:0};
        previous.count++; td.set(key,previous);
      }
      if (!malformed) scorers = [...td.values()];
    }
    const score = value => {const n=numeric(value);return n !== null && n >= 0 ? n : null;};
    return {state:type.state,status:type.detail || type.description || 'Status unavailable',
      homeScore:score(home.score),awayScore:score(away.score),
      checkedAt:new Date().toISOString(),scorers,players:[...players.values()],participation};
  }
  async function load(game,get=fetch) {
    if (!/^\d+$/.test(String(game?.id))) throw Error('Invalid event');
    const controller = new AbortController(), timer = setTimeout(()=>controller.abort(),8000);
    try {
      const r = await get(endpoint+encodeURIComponent(game.id),{cache:'no-store',credentials:'omit',signal:controller.signal});
      if (!r.ok) throw Error('Live stats unavailable');
      return normalize(game,await r.json());
    } finally { clearTimeout(timer); }
  }
  const statGroups={
    rushing:[['carries','carries'],['rushYards','rush yds'],['rushTD','rush TD']],
    receiving:[['targets','targets'],['receptions','receptions'],['recYards','rec yds'],['recTD','rec TD']],
    passing:[['passCompletions','completions'],['passAttempts','pass attempts'],['passYards','pass yds'],['passTD','pass TD']]
  };
  const fields=Object.values(statGroups).flat();
  const hasGroup=(p,group)=>group.some(([k])=>Number.isInteger(p[k]));
  const statText = (p,fields,unknown=false) => fields.filter(([k])=>unknown||Number.isInteger(p[k]))
    .map(([k,label])=>(Number.isInteger(p[k])?p[k]:'—')+' '+label).join(' · ');
  function filterPlayers(players,query,category) {
    const q=String(query||'').trim().toLowerCase();
    return players.filter(p=>(!q||(p.name+' '+p.team).toLowerCase().includes(q))
      &&(category==='all'?hasGroup(p,fields):Object.hasOwn(statGroups,category)&&hasGroup(p,statGroups[category])))
      .sort((a,b)=>a.team.localeCompare(b.team)||a.name.localeCompare(b.name));
  }
  function renderPlayerStats(root,data,game,make,wasOpen,isDetail,focusInfo) {
    const details=make('details');
    details.setAttribute('data-live-game',String(game.id));
    details.open=wasOpen;
    const finalState=finalSummaryState(game,data);
    const description=data.state!=='post'?'Current player stats (reported)':finalState==='conflict'?'Reported player stats (final scores disagree)':finalState==='incomplete'?'Reported player stats (final score incomplete)':'Final player stats (reported)';
    details.append(make('summary','',isDetail?description:'All reported offensive players'));
    const list=make('ul','live-player-list');
    const filter=()=>{const current=root.livePlayerFilter?.game===String(game.id)?root.livePlayerFilter:{game:String(game.id),query:'',category:'all'};
      return current;};
    const state=filter();
    function renderList(){
      const rows=filterPlayers(data.players,state.query,state.category);
      list.replaceChildren();
      if(!rows.length)list.append(make('li','small muted','No matching reported players.'));
      for(const p of rows){
        const item=make('li','',p.name+' ('+p.team+')');
        if(isDetail){
          for(const [name,group] of Object.entries(statGroups)){
            if((state.category==='all'||state.category===name)&&hasGroup(p,group))item.append(make('div','small muted',statText(p,group,true)));
          }
        }else item.append(make('div','small muted',statText(p,fields)));
        list.append(item);
      }
    }
    if(isDetail){
      const search=make('input','live-player-search'),category=make('select','live-player-category');
      search.type='search';search.value=state.query;search.placeholder='Player or team';
      search.setAttribute('aria-label','Search reported players by player or team');
      category.setAttribute('aria-label','Filter reported stats by category');
      for(const [value,label] of [['all','All categories'],['receiving','Receiving'],['rushing','Rushing'],['passing','Passing']]){
        const o=make('option','',label);o.value=value;category.append(o);
      }
      category.value=state.category;
      const update=()=>{state.query=search.value;state.category=category.value;root.livePlayerFilter=state;renderList();};
      search.addEventListener?.('input',update);category.addEventListener?.('change',update);
      details.append(make('p','small muted','Search by player/team, or filter receiving, rushing and passing. — = not reported, not zero.'),search,category);
      root.livePlayerFilter=state;
    }
    renderList();details.append(list);root.append(details);
    if(focusInfo){
      const control=details.querySelector?.('.'+focusInfo.cls);
      if(control){
        control.focus({preventScroll:true});
        if(focusInfo.cls==='live-player-search'&&focusInfo.start!==null)control.setSelectionRange(focusInfo.start,focusInfo.end);
      }
    }
  }
  const scheduleFinal=game=>game?.state==='post'||(!game?.state&&/final|completed/i.test(game?.status||''));
  // A completed ESPN summary is a single final report, not sportsbook settlement.
  // Compare against a known final scoreboard, never an earlier in-game score.
  function finalSummaryState(game,data) {
    if(data?.state!=='post')return 'not-final';
    if(![data.homeScore,data.awayScore].every(score=>Number.isSafeInteger(score)&&score>=0))return 'incomplete';
    const schedule=[numeric(game?.home?.score),numeric(game?.away?.score)];
    if(!scheduleFinal(game)||!schedule.every(score=>score!==null&&score>=0))return 'reported';
    return schedule[0]===data.homeScore&&schedule[1]===data.awayScore?'agree':'conflict';
  }
  function finalScoreText(game, record, scoreboardLabel) {
    const pair=(away,home)=>[away,home].map(numeric).every(n=>n!==null && n>=0) ? [Number(away),Number(home)].join('–') : null;
    const scoreboard=scheduleFinal(game)?pair(game.away.score,game.home.score):null;
    const summary=record?.data?.state==='post' ? pair(record.data.awayScore,record.data.homeScore) : null;
    const summaryLabel=record?.stale?'last ESPN summary (not current)':'ESPN summary';
    if(scoreboard && summary) {
      if(scoreboard!==summary) return 'Final score discrepancy · '+scoreboardLabel+': '+scoreboard+' · '+summaryLabel+': '+summary+' · awaiting agreement';
      return 'Final · '+scoreboard+' · '+scoreboardLabel+' and '+summaryLabel+' agree';
    }
    if(scoreboard) return 'Final · '+scoreboard+' · '+scoreboardLabel;
    if(summary) return 'Final · '+summary+' · '+summaryLabel;
    return 'Final score incomplete';
  }
  function render(root, record, game, make, format, expanded, omitScore=false) {
    const isDetail=expanded===undefined;
    const wasOpen = expanded ?? root.querySelector?.("details[data-live-game]")?.open ?? isDetail;
    const active=root.ownerDocument?.activeElement;
    const focusInfo=isDetail&&active&&root.contains?.(active)&&['live-player-search','live-player-category'].includes(active.className)
      ?{cls:active.className,start:active.selectionStart??null,end:active.selectionEnd??null}:null;
    root.replaceChildren();
    if (!record) {root.append(make('p','small muted','Checking live ESPN player stats…'));return;}
    const data = record.data;
    if (!data) {root.append(make('p','small muted','Live player data unavailable. No live prices or picks verified.'));return;}
    if(isDetail)root.append(make('h2','',data.state==='post'?'Game stats':'Live game stats'));
    const stamp=Date.parse(data.checkedAt), now=Date.now();
    const stale=record.stale||!Number.isFinite(stamp)||stamp>now+30000||(data.state==='in'&&now-stamp>120000);
    const finalState=finalSummaryState(game,data);
    const detailStatus=finalState==='conflict'?'ESPN reports final; scores disagree':finalState==='incomplete'?'ESPN reports final; final score incomplete':finalState==='reported'?'Final ESPN summary (scoreboard final not confirmed)':data.status;
    root.append(make('p','small muted',(stale?'Last ESPN check (not current)':'ESPN game stats')+' · '+format(data.checkedAt)+(omitScore?'':' · '+detailStatus+
      (data.awayScore === null || data.homeScore === null?'':' · '+data.awayScore+'–'+data.homeScore))));
    root.append(make('h4','','Touchdowns reported'+(data.state==='post'?'':' so far')));
    if (data.scorers?.length) {
      const list=make('ul');
      for(const s of data.scorers) list.append(make('li','',s.name+' ('+s.team+') · '+s.count+' TD'+(s.count===1?'':'s')));
      root.append(list);
    } else root.append(make('p','small muted',Array.isArray(data.scorers)?'No touchdowns reported.':'Touchdown scoring feed unavailable.'));
    if (data.state === 'post' && !isDetail) return;
    if(data.state!=='post'){
      root.append(make('h4','','In-game usage leaders'));
      root.append(make('p','small muted','Most reported carries + targets by team, not a prediction. Live sportsbook prices and remaining touchdown probability are not verified.'));
      for (const team of [game.away,game.home]) {
        const leaders=data.participation.filter(p=>p.team===team.abbreviation).slice(0,3);
        root.append(make('h4','',team.name));
        if(!leaders.length){root.append(make('p','small muted','No reported rushing or target activity available.'));continue;}
        const list=make('ol');
        for(const p of leaders) {
          const item=make('li','',p.name+' · '+p.opportunities+' reported opportunities');
          item.append(make('div','small muted',statText(p,[['carries','carries'],['rushYards','rush yds'],['targets','targets'],['receptions','receptions'],['recYards','rec yds'],['rushTD','rush TD'],['recTD','rec TD']])));
          list.append(item);
        }
        root.append(list);
      }
      const pass=data.players.filter(p=>hasGroup(p,statGroups.passing)).sort((a,b)=>(b.passYards??-1)-(a.passYards??-1));
      if(pass.length) {
        root.append(make('h4','','Passing so far'));
        const list=make('ul');
        for(const p of pass) list.append(make('li','',p.name+' ('+p.team+') · '+statText(p,statGroups.passing)));
        root.append(list);
      }
    }
    if(data.players.some(p=>hasGroup(p,fields)))renderPlayerStats(root,data,game,make,wasOpen,isDetail,focusInfo);
    else if(isDetail)root.append(make('p','small muted','No current offensive player stats reported.'));
    root.append(make('p','small muted','Only reported stats are shown; missing stats and current on-field availability are not assumed.'));
  }
  return {load,normalize,render,finalScoreText,finalSummaryState};
})();
if (typeof module !== 'undefined' && module.exports) module.exports = LiveGame;
