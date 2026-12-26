"""Descriptive opponent context from reconciled earlier ESPN box-score rows.

Do not infer a player's chance or availability from these aggregates.
"""
from collections import defaultdict
from datetime import datetime, timezone, timedelta
import re


def stamp(value):
    try:
        date = datetime.fromisoformat(str(value).replace('Z', '+00:00'))
        return date.astimezone(timezone.utc) if date.tzinfo else None
    except (ValueError, TypeError):
        return None


def integer(value, signed=False):
    if not re.fullmatch(r'-?\d+' if signed else r'\d+', str(value)):
        raise ValueError('not an explicit integer')
    return int(value)


def prepare(history, now):
    if not isinstance(history, dict):
        return {}
    checked = stamp(history.get('checked_at'))
    rows = history.get('rows')
    if (history.get('status') != 'ok' or not checked or not isinstance(rows, list)
            or not timedelta(0) <= now - checked <= timedelta(hours=24)):
        return {}
    groups, output = defaultdict(list), defaultdict(list)
    for row in rows:
        if isinstance(row, dict) and re.fullmatch(r'\d+', str(row.get('event_id', ''))):
            groups[str(row['event_id'])].append(row)
    for eid, game_rows in groups.items():
        dates = {stamp(row.get('game_date')) for row in game_rows}
        labels = {str(row.get('game', '')) for row in game_rows}
        if len(dates) != 1 or None in dates or len(labels) != 1:
            continue
        date = next(iter(dates))
        sides = next(iter(labels)).split(' at ')
        if (len(sides) != 2 or not all(sides) or sides[0] == sides[1]
                or any(not isinstance(row.get('team'), str) for row in game_rows)
                or set(sides) != {row['team'] for row in game_rows}):
            continue
        # Exclude the entire UTC day of the run and of the snapshot, even if the clock is earlier.
        if date.date() >= min(now, checked).date() or now - date > timedelta(days=90):
            continue
        values, seen, athlete_teams = {}, set(), {}
        for team in sides:
            buckets = {cat: [row for row in game_rows if row['team'] == team and row.get('category') == cat]
                       for cat in ('passing', 'receiving', 'defensive')}
            if not all(buckets.values()):
                break
            try:
                for cat, bucket in buckets.items():
                    for row in bucket:
                        pid = str(row.get('player_id', ''))
                        key = (pid, cat)
                        if (not re.fullmatch(r'\d+', pid) or key in seen or
                                athlete_teams.get(pid, team) != team or not isinstance(row.get('stats'), dict)):
                            raise ValueError('ambiguous or missing athlete')
                        seen.add(key)
                        athlete_teams[pid] = team
                pa = pc = py = sa = rc = ry = dc = 0
                for row in buckets['passing']:
                    s = row['stats']
                    a, b = (integer(x) for x in str(s['C/ATT']).split('/'))
                    q, _loss = (integer(x) for x in str(s['SACKS']).split('-'))
                    if a > b:
                        raise ValueError('invalid completion count')
                    pc += a
                    pa += b
                    py += integer(s['YDS'], True)
                    sa += q
                for row in buckets['receiving']:
                    rc += integer(row['stats']['REC'])
                    ry += integer(row['stats']['YDS'], True)
                for row in buckets['defensive']:
                    sacks = str(row['stats']['SACKS'])
                    if not re.fullmatch(r'\d+(?:\.[05])?', sacks):
                        raise ValueError('not an explicit half-integer sack credit')
                    dc += float(sacks)
                if pc != rc or py != ry or pa <= 0:
                    break
                values[team] = (pa, pc, py, sa, dc)
            except (KeyError, ValueError, TypeError):
                break
        if len(values) != 2:
            continue
        a, b = sides
        if values[a][3] != values[b][4] or values[b][3] != values[a][4]:
            continue
        for team, opp in ((a, b), (b, a)):
            pa, pc, py, sa, _ = values[opp]
            own = values[team]
            output[team].append((date, eid, pa, pc, py, sa, own[0], own[3]))
    return output


def context(index, history, opponent, event_id, game_start):
    start = stamp(game_start)
    if not start or not re.fullmatch(r'\d+', str(event_id)):
        return None
    rows = sorted((row for row in index.get(opponent, [])
                   if row[1] != str(event_id) and row[0].date() < start.date()), reverse=True)[:8]
    if len(rows) < 3:
        return None
    pa, pc, py, sa, own_pa, own_sa = (sum(row[i] for row in rows) for i in range(2, 8))
    return dict(status='descriptive_only', opponent=opponent, games=len(rows),
                first_game_date=rows[-1][0].isoformat(), last_game_date=rows[0][0].isoformat(),
                history_checked_at=history['checked_at'], passing_yards_allowed=py,
                pass_attempts_allowed=pa, receptions_allowed=pc, def_sacks_credited=sa,
                def_dropbacks_proxy=pa+sa, off_sacks_suffered=own_sa,
                off_dropbacks_proxy=own_pa+own_sa)
