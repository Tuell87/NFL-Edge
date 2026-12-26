/* Join provider events to a unique ordered ESPN matchup, without replacing either clock. */
const GameIdentity = (() => {
  const name = value => String(value || '').trim().replace(/\s+/g,' ').toLowerCase();
  const event = game => game?.away?.name + ' @ ' + game?.home?.name;
  const stamp = value => Date.parse(value);
  const valid = game => typeof game?.id === 'string' && /^\d+$/.test(game.id)
    && typeof game?.away?.name === 'string' && typeof game?.home?.name === 'string'
    && !!name(game.away.name) && !!name(game.home.name) && name(game.away.name) !== name(game.home.name)
    && Number.isFinite(stamp(game.start));
  const fresh = (value, now) => stamp(value) <= now + 300000 && now - stamp(value) <= 86400000;
  const manualScope = (game,now) => valid(game) && fresh(game.score_checked_at,now)
    && ((game.state==='pre' && stamp(game.start)>now) || game.state==='in');
  function validQuote(row) {
    if(typeof row?.event!=='string'||!Number.isSafeInteger(row.odds)||Math.abs(row.odds)<100)return false;
    const teams=row.event.split(' @ ');
    if(teams.length!==2||teams.some(team=>!name(team))||name(teams[0])===name(teams[1]))return false;
    if(typeof row.market!=='string'||typeof row.side!=='string')return false;
    if(row.market.startsWith('player_')){
      if(typeof row.player!=='string'||!row.player.trim())return false;
      if(row.market==='player_anytime_td')return row.side.trim().toLowerCase()==='yes'&&row.line==null;
      return ['over','under'].includes(row.side.trim().toLowerCase())&&Number.isFinite(row.line);
    }
    if(row.player!=='')return false;
    if(row.market==='totals')return ['Over','Under'].includes(row.side)&&Number.isFinite(row.line);
    if(!teams.includes(row.side))return false;
    return row.market==='h2h'?row.line===null:row.market==='spreads'&&Number.isFinite(row.line);
  }
  const upcoming = (game, now) => valid(game) && game.state === 'pre' && stamp(game.start) > now
    && fresh(game.score_checked_at, now);
  const same = (a,b) => valid(a) && valid(b) && a.id === b.id && stamp(a.start) === stamp(b.start)
    && name(event(a)) === name(event(b));
  const candidates = (row, games) => games.filter(game => valid(game) && name(row.event) === name(event(game))
    && Math.abs(stamp(row.commence_time) - stamp(game.start)) <= 1800000);
  // A reversed ordered matchup cannot bind, but it also is not a genuinely unrelated provider-only event.
  const possibleCandidates = (row,games) => games.filter(game=>valid(game)
    && [name(event(game)),name(game.home.name+' @ '+game.away.name)].includes(name(row.event))
    && Math.abs(stamp(row.commence_time)-stamp(game.start))<=1800000);
  const coverage = (game, snapshot) => Array.isArray(snapshot?.coverage) ? snapshot.coverage.filter(row =>
    row && String(row.event_id) === game.id && stamp(row.commence_time) === stamp(game.start)
    && (!row.event || name(row.event) === name(event(game)))) : [];
  function resolve(game, games, snapshot, now = Date.now()) {
    const records = coverage(game, snapshot);
    const raw = [...(snapshot?.status==='ok' && Array.isArray(snapshot.markets) ? snapshot.markets.filter(row=>typeof row?.market==='string'&&row.market.startsWith('player_')) : []),
      ...(Array.isArray(snapshot?.game_markets) ? snapshot.game_markets.filter(row=>typeof row?.market==='string'&&!row.market.startsWith('player_')) : [])];
    if (!upcoming(game, now) || games.filter(g=>same(g,game)).length !== 1 || !fresh(snapshot?.updated_at,now))
      return {rows:[], ambiguous:false, unmatched:true, coverage:records};
    const close = raw.filter(row => name(row.event) === name(event(game))
      && Math.abs(stamp(row.commence_time)-stamp(game.start))<=1800000);
    const groups = new Map();
    for (const row of close) {
      const provider = row.provider;
      if (!groups.has(provider)) groups.set(provider, []);
      groups.get(provider).push(row);
    }
    let ambiguous = false;
    const rows=[];
    for (const [provider,group] of groups) {
      const id = row => typeof row.provider_event_id==='string' && row.provider_event_id.trim() ? row.provider_event_id : Number.isSafeInteger(row.provider_event_id) ? String(row.provider_event_id) : null;
      const ids=new Set(group.map(id));
      const times=new Set(group.map(row=>stamp(row.commence_time)));
      if (!['The Odds API','PropLine'].includes(provider) || ids.size !== 1
          || !id(group[0])
          || times.size !== 1 || group.some(row=> {
            const matches=candidates(row,games);
            return matches.length!==1 || !same(matches[0],game);
          })) {ambiguous=true;continue;}
      // Reused provider ID at another ordered event/time is contradictory.
      if(raw.some(row=>row.provider===provider && id(row)===id(group[0])
          && (name(row.event)!==name(event(game)) || stamp(row.commence_time)!==stamp(group[0].commence_time)))) {
        ambiguous=true;continue;
      }
      for(const row of group) {
        if(records.some(record=>record.status==='ambiguous_identity' && record.provider===provider && record.market===row.market)) {
          ambiguous=true;continue;
        }
        if(stamp(row.commence_time)>now && fresh(row.bookmaker_updated,now) && validQuote(row))rows.push(row);
      }
    }
    return {rows, ambiguous, unmatched:!close.length && raw.some(row=>name(row.event)===name(event(game))), coverage:records};
  }
  return {event, name, valid, validQuote, manualScope, upcoming, fresh, same, candidates, possibleCandidates, coverage, resolve};
})();
if(typeof module!=='undefined' && module.exports) module.exports=GameIdentity;
