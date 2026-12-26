'use strict';

function updateSearchChoices(rows, fields) {
  const select = document.getElementById('search-choice');
  if (!select) return;
  const input = document.getElementById('search');
  const previous = select.value;
  const names = new Set();
  for (const row of rows) {
    for (const field of fields) {
      const name = row[field];
      if (typeof name === 'string' && name.trim()) names.add(name.trim());
    }
  }

  select.replaceChildren(
    new Option(select.dataset.defaultLabel, ''),
    ...(document.getElementById('selected-game-filter') ? [new Option('Selected games…', 'games')] : []),
    new Option('Custom search…', 'custom'),
    ...Array.from(names).sort((a, b) => a.localeCompare(b))
      .map(name => new Option(name, 'name:' + name))
  );
  if ([...select.options].some(option => option.value === previous)) {
    select.value = previous;
  } else {
    input.value = '';
  }

  select.onchange = () => {
    const custom = select.value === 'custom';
    if (select.value === 'games') {
      const games = document.getElementById('selected-game-filter');
      if (games) { games.open = true; games.querySelector('summary')?.focus(); }
      input.value = '';
    }
    input.hidden = !custom;
    if (custom) {
      input.focus();
      input.select();
    } else {
      input.value = select.value.startsWith('name:') ? select.value.slice('name:'.length) : '';
    }
    input.dispatchEvent(new Event('input', {bubbles: true}));
  };
}


// Scope by event ID AND exact kickoff. Display labels are never identity keys.
function playerGameKey(id, time) {
  return typeof id === 'string' && /^\d+$/.test(id) && Number.isFinite(Date.parse(time))
    ? JSON.stringify([id, Date.parse(time)]) : null;
}
function normalizedTeam(value) {
  return typeof value === 'string' ? value.trim().replace(/\s+/g, ' ').toLowerCase() : '';
}
function gamePair(label) {
  if (typeof label !== 'string') return null;
  const teams = label.trim().split(/\s+(?:at|@)\s+/i).map(normalizedTeam);
  return teams.length === 2 && teams.every(Boolean) && teams[0] !== teams[1] ? teams : null;
}
function freshPlayerSnapshot(data, now = Date.now()) {
  const stamp = Date.parse(data?.checked_at);
  return Number.isFinite(stamp) && stamp <= now + 300000 && now - stamp <= 86400000;
}
function validPlayerSchedule(schedule, now = Date.now()) {
  return ['ok','no_games'].includes(schedule?.status) && Array.isArray(schedule?.games) && freshPlayerSnapshot(schedule, now);
}
function playerGameChoices(rows, schedule, upcoming, now = Date.now()) {
  const options = new Map(), conflicted = new Set();
  const add = (key, label) => {
    if (!key || !label) return;
    if (options.has(key) && JSON.stringify(gamePair(options.get(key))) !== JSON.stringify(gamePair(label))) conflicted.add(key);
    else options.set(key, label);
  };
  if (upcoming) {
    if (!validPlayerSchedule(schedule, now)) return [];
    const ids = new Set(), duplicate = new Set();
    for (const game of schedule.games || []) {
      if (ids.has(game.id)) duplicate.add(game.id);
      ids.add(game.id);
      if (game.state !== 'pre' || Date.parse(game.start) <= now || !game.away?.name || !game.home?.name) continue;
      const key = playerGameKey(game.id, game.start);
      add(key, game.away.name + ' @ ' + game.home.name);
    }
    for (const key of options.keys()) if (duplicate.has(JSON.parse(key)[0])) conflicted.add(key);
  } else {
    for (const row of rows) {
      const pair = gamePair(row.game);
      if (pair?.includes(normalizedTeam(row.team))) add(playerGameKey(row.event_id, row.game_date), row.game.trim());
    }
  }
  return [...options].filter(([key]) => !conflicted.has(key)).sort((a,b) => JSON.parse(a[0])[1] - JSON.parse(b[0])[1]);
}
function playerGameFilter(row, selected, upcoming, choices, now = Date.now()) {
  if (!upcoming && !selected.size) return true;
  const key = playerGameKey(row.event_id, upcoming ? row.game_start : row.game_date);
  if (!key || (selected.size && !selected.has(key))) return false;
  const pair = gamePair(choices.get(key));
  if (!pair || !pair.includes(normalizedTeam(row.team))) return false;
  if (!upcoming) return JSON.stringify(pair) === JSON.stringify(gamePair(row.game));
  return Date.parse(row.game_start) > now && pair.includes(normalizedTeam(row.opponent)) &&
    normalizedTeam(row.team) !== normalizedTeam(row.opponent);
}
function upcomingPlayerData(data, schedule, now = Date.now()) {
  if (!['ok','no_upcoming_player_matchups'].includes(data?.status) || !Array.isArray(data.matchups))
    return {status:'unavailable', rows:[]};
  if (!freshPlayerSnapshot(data, now)) return {status:'stale', rows:[]};
  if (!validPlayerSchedule(schedule, now)) return {status:'schedule_unavailable', rows:[]};
  const choices = new Map(playerGameChoices([], schedule, true, now));
  const rows = data.matchups.filter(row=>playerGameFilter(row, new Set(), true, choices, now));
  return {status:'ok', rows};
}
function mountPlayerGameChoices(rows, schedule, upcoming, selected, onChange) {
  const host = document.getElementById('selected-game-options');
  if (!host) return new Map();
  const choices = new Map(playerGameChoices(rows, schedule, upcoming));
  host.replaceChildren();
  const status = document.getElementById('selected-game-status');
  const refresh = () => { status.textContent = selected.size ? selected.size + ' game(s) selected' : 'All games'; onChange(); };
  for (const [key,label] of choices) {
    const wrapper = document.createElement('label'), box = document.createElement('input');
    box.type = 'checkbox'; box.checked = selected.has(key);
    box.addEventListener('change', () => { if (box.checked) selected.add(key); else selected.delete(key); refresh(); });
    wrapper.append(box, document.createTextNode(label + ' · ' + new Date(JSON.parse(key)[1]).toLocaleString()));
    host.append(wrapper);
  }
  if (!choices.size) host.textContent = upcoming ? (validPlayerSchedule(schedule) ? 'No verified upcoming games in this snapshot.' : 'Upcoming schedule unavailable or stale.') : 'No identified completed games in this snapshot.';
  document.getElementById('selected-game-clear').onclick = () => { selected.clear(); for (const box of host.querySelectorAll('input')) box.checked = false; refresh(); };
  return choices;
}
// Descriptive context only: exact upcoming matchup, sample dates and explicit denominators.
function reportedOpponentContext(snapshot,row,now=Date.now()) {
  const entries=Array.isArray(snapshot?.opponent_contexts)?snapshot.opponent_contexts:[];
  const matches=entries.filter(c=>c?.event_id===String(row?.event_id)&&c.game_start===row.game_start&&c.opponent===row.opponent);
  if(matches.length!==1)return null;
  const c=matches[0], checked=Date.parse(c.history_checked_at), first=Date.parse(c.first_game_date), last=Date.parse(c.last_game_date), start=Date.parse(row.game_start);
  if(c.status!=='descriptive_only'||!Number.isSafeInteger(c.games)||c.games<3||c.games>8||
      ![checked,first,last,start].every(Number.isFinite)||checked>now||now-checked>86400000||
      first>last||last>=checked||last>=start||start<=now||
      new Date(last).toISOString().slice(0,10)>=new Date(checked).toISOString().slice(0,10)||
      new Date(last).toISOString().slice(0,10)>=new Date(start).toISOString().slice(0,10))return null;
  const fields=['passing_yards_allowed','pass_attempts_allowed','receptions_allowed','def_sacks_credited','def_dropbacks_proxy','off_sacks_suffered','off_dropbacks_proxy'];
  if(!fields.every(k=>Number.isSafeInteger(c[k]))||c.pass_attempts_allowed<=0||c.receptions_allowed<0||
      c.receptions_allowed>c.pass_attempts_allowed||c.def_sacks_credited<0||c.def_dropbacks_proxy!==c.pass_attempts_allowed+c.def_sacks_credited||
      c.off_sacks_suffered<0||c.off_dropbacks_proxy<=c.off_sacks_suffered)return null;
  const dates=new Date(first).toLocaleDateString()+'–'+new Date(last).toLocaleDateString();
  return {sample:c.games+' reconciled reported games · '+dates+' (not official team totals)',
    pass:(c.passing_yards_allowed/c.pass_attempts_allowed).toFixed(2)+' gross passing yards allowed per attempt ('+c.passing_yards_allowed+' yards / '+c.pass_attempts_allowed+' attempts)',
    sacks:(100*c.def_sacks_credited/c.def_dropbacks_proxy).toFixed(1)+'% credited sacks per proxy dropback ('+c.def_sacks_credited+' / '+c.def_dropbacks_proxy+')',
    offenseSacks:(100*c.off_sacks_suffered/c.off_dropbacks_proxy).toFixed(1)+'% sacks suffered per proxy dropback ('+c.off_sacks_suffered+' / '+c.off_dropbacks_proxy+')'};
}
if (typeof module !== 'undefined' && module.exports) module.exports = {playerGameKey,playerGameChoices,playerGameFilter,upcomingPlayerData,reportedOpponentContext};
