/* ESPN's public, credential-free scoreboard; published snapshots remain the fallback. */
const LiveScoreboard = (() => {
  const url = 'https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard';
  const validId = id => typeof id === 'string' && /^\d+$/.test(id);
  const states = ['pre', 'in', 'post'];
  const validTeam = team => typeof team?.name === 'string' && team.name.trim()
    && typeof team.abbreviation === 'string' && team.abbreviation.trim();
  const valid = game => validId(game?.id) && Number.isFinite(Date.parse(game.start))
    && validTeam(game.home) && validTeam(game.away)
    && game.home.abbreviation !== game.away.abbreviation && states.includes(game.state);
  const score = value => /^\d{1,3}$/.test(String(value ?? '')) ? String(value) : null;
  function normalize(payload) {
    if (!Array.isArray(payload?.events)) throw Error('Invalid ESPN scoreboard');
    const games = [], ids = new Set();
    for (const event of payload.events) {
      const entries = event?.competitions?.[0]?.competitors;
      if (!Array.isArray(entries)) continue;
      const team = side => {
        const matches = entries.filter(entry => entry?.homeAway === side);
        if (matches.length !== 1) return null;
        const entry = matches[0];
        return {name: entry.team?.displayName, abbreviation: entry.team?.abbreviation, score: score(entry.score)};
      };
      const type = event.status?.type;
      const game = {id:event.id, start:event.date, home:team('home'), away:team('away'),
        state:type?.state, status:type?.description, schedule_week:'current'};
      if (!valid(game) || typeof game.status !== 'string' || !game.status.trim()
        || (game.state !== 'pre' && [game.home.score,game.away.score].includes(null))
        || (game.state === 'post' && type.completed !== true)) continue;
      if (ids.has(game.id)) throw Error('Duplicate ESPN game identity');
      ids.add(game.id); games.push(game);
    }
    if (!games.length) throw Error('Empty or unusable ESPN scoreboard');
    return games;
  }
  const matches = (a,b) => a.home.abbreviation === b.home.abbreviation
    && a.away.abbreviation === b.away.abbreviation;
  async function read(resource, get) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const res = await get(resource, {cache:'no-store', signal:controller.signal, credentials:'omit'});
      if (!res.ok) throw Error('Scoreboard unavailable');
      return await res.json();
    } finally { clearTimeout(timer); }
  }
  async function load(get = fetch, previous = []) {
    const [published, direct] = await Promise.allSettled([
      read('./data/games.json', get), read(url, get).then(normalize)
    ]);
    const data = published.status === 'fulfilled' ? published.value : {};
    const snapshot = data?.status === 'ok' && Array.isArray(data.games)
      ? data.games.filter(valid).map(g => ({...g, score_source:'published', score_checked_at:data.checked_at || null})) : [];
    const ordered = new Map(snapshot.map(g => [g.id,g]));
    for (const g of previous.filter(valid)) {
      const old = ordered.get(g.id);
      if (old && !matches(old,g)) continue;
      if (['espn','last_espn'].includes(g.score_source) && (!old || states.indexOf(g.state) > states.indexOf(old.state) || (g.state === old.state && Date.parse(g.score_checked_at) >= Date.parse(old.score_checked_at))))
        ordered.set(g.id,{...g,score_source:'last_espn'});
    }
    let count = 0;
    const checked = new Date().toISOString();
    if (direct.status === 'fulfilled') {
      for (const g of direct.value) {
        const old = ordered.get(g.id);
        if (old && (!matches(old,g) || states.indexOf(g.state) < states.indexOf(old.state))) continue;
        ordered.set(g.id,{...g,score_source:'espn',score_checked_at:checked});
        count++;
      }
    }
    return {games:[...ordered.values()], liveCount:count, snapshotChecked:data?.checked_at || null,
      checked, coverage:data?.schedule_coverage};
  }
  function label(g, format) {
    const time = g.score_checked_at ? ' · checked ' + format(g.score_checked_at) : '';
    return (g.score_source === 'espn' ? 'ESPN scoreboard' : g.score_source === 'last_espn'
      ? 'Last ESPN check (not current)' : 'Published snapshot (not live)') + time;
  }
  return {load, normalize, label};
})();
if (typeof module !== 'undefined' && module.exports) module.exports = LiveScoreboard;
