/* Credential-free, descriptive in-game ESPN stats. No sportsbook odds or probability inference. */
const LiveGame = (() => {
  const endpoint = 'https://site.api.espn.com/apis/site/v2/sports/football/nfl/summary?event=';
  const numeric = value => {
    if (typeof value !== 'string' && typeof value !== 'number') return null;
    if (!/^-?\d+$/.test(String(value))) return null;
    const n = Number(value);
    return Number.isSafeInteger(n) ? n : null;
  };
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
          players.set(key,p);
        }
      }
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
  const statText = (p,fields) => fields.filter(([k])=>Number.isInteger(p[k])).map(([k,label])=>p[k]+' '+label).join(' · ');
  function finalScoreText(game, record, scoreboardLabel) {
    const pair=(away,home)=>[away,home].map(numeric).every(n=>n!==null && n>=0) ? [Number(away),Number(home)].join('–') : null;
    const scoreboard=pair(game.away.score,game.home.score);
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
    const wasOpen = expanded ?? root.querySelector?.("details[data-live-game]")?.open ?? false;
    root.replaceChildren();
    if (!record) {root.append(make('p','small muted','Checking live ESPN player stats…'));return;}
    const data = record.data;
    if (!data) {root.append(make('p','small muted','Live player data unavailable. No live prices or picks verified.'));return;}
    root.append(make('p','small muted',(record.stale?'Last ESPN check (not current)':'ESPN game stats')+' · '+format(data.checkedAt)+(omitScore?'':' · '+data.status+
      (data.awayScore === null || data.homeScore === null ? (data.state==='post'?' · Final score incomplete':'') : ' · '+data.awayScore+'–'+data.homeScore))));
    root.append(make('h4','','Touchdowns reported'+(data.state==='post'?'':' so far')));
    if (data.scorers?.length) {
      const list=make('ul');
      for(const s of data.scorers) list.append(make('li','',s.name+' ('+s.team+') · '+s.count+' TD'+(s.count===1?'':'s')));
      root.append(list);
    } else root.append(make('p','small muted',Array.isArray(data.scorers)?'No touchdowns reported.':'Touchdown scoring feed unavailable.'));
    if (data.state === 'post') return;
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
    const pass=data.players.filter(p=>Number.isInteger(p.passYards)||Number.isInteger(p.passTD)).sort((a,b)=>(b.passYards??-1)-(a.passYards??-1));
    if(pass.length) {
      root.append(make('h4','','Passing so far'));
      const list=make('ul');
      for(const p of pass) list.append(make('li','',p.name+' ('+p.team+') · '+statText(p,[['passYards','pass yds'],['passTD','pass TD']])));
      root.append(list);
    }
    const all = data.players.filter(p => ['carries','rushYards','targets','receptions','recYards','rushTD','recTD','passYards','passTD'].some(k=>Number.isInteger(p[k])));
    if (all.length) {
      const details = make('details');
      details.setAttribute('data-live-game',String(game.id));
      details.open=wasOpen;
      details.append(make('summary','','All reported offensive players'));
      const list=make('ul');
      for (const p of all.sort((a,b)=>a.team.localeCompare(b.team)||a.name.localeCompare(b.name))) {
        const item=make('li','',p.name+' ('+p.team+')');
        item.append(make('div','small muted',statText(p,[['carries','carries'],['rushYards','rush yds'],['targets','targets'],['receptions','receptions'],['recYards','rec yds'],['rushTD','rush TD'],['recTD','rec TD'],['passYards','pass yds'],['passTD','pass TD']])));
        list.append(item);
      }
      details.append(list);root.append(details);
    }
    root.append(make('p','small muted','Only reported stats are shown; missing stats and current on-field availability are not assumed.'));
  }
  return {load,normalize,render,finalScoreText};
})();
if (typeof module !== 'undefined' && module.exports) module.exports = LiveGame;
