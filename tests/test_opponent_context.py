import unittest
from datetime import datetime, timezone
from scripts.opponent_context import prepare, context
from tests.test_matchups import mod

NOW = datetime(2026, 12, 26, 19, tzinfo=timezone.utc)

def game(eid, date):
    def row(team, player, category, stats):
        return dict(event_id=str(eid), game_date=date, game='Team A at Team B',
                    team=team, player_id=str(player), category=category, stats=stats)
    return [row('Team A', 1, 'passing', dict(YDS='200', **{'C/ATT':'15/25','SACKS':'1-7'})),
            row('Team A', 2, 'receiving', {'YDS':'200','REC':'15'}),
            row('Team A', 3, 'defensive', {'SACKS':'0.5'}),
            row('Team A', 4, 'defensive', {'SACKS':'0.5'}),
            row('Team B', 5, 'passing', dict(YDS='150', **{'C/ATT':'12/20','SACKS':'1-6'})),
            row('Team B', 6, 'receiving', {'YDS':'150','REC':'12'}),
            row('Team B', 7, 'defensive', {'SACKS':'1'})]

def archive(rows, checked='2026-12-26T18:00Z'):
    return dict(status='ok', checked_at=checked, rows=rows)

class OpponentContextTests(unittest.TestCase):
    def test_reconciled_prior_games_only(self):
        h=archive(game(1,'2026-12-01T00:00Z')+game(2,'2026-12-08T00:00Z')+game(3,'2026-12-15T00:00Z')+
                  game(4,'2026-12-26T00:00Z')+game(5,'2026-12-27T00:00Z'))
        idx=prepare(h,NOW)
        c=context(idx,h,'Team B','9','2026-12-27T18:00Z')
        self.assertEqual((c['games'],c['passing_yards_allowed'],c['pass_attempts_allowed'],c['receptions_allowed']), (3,600,75,45))
        self.assertEqual((c['def_sacks_credited'],c['def_dropbacks_proxy'],c['off_sacks_suffered'],c['off_dropbacks_proxy']), (3,78,3,63))
        self.assertIsNone(context(idx,h,'Team B','3','2026-12-27T18:00Z'))
        self.assertIsNone(context(idx,h,'Unknown','9','2026-12-27T18:00Z'))
    def test_malformed_and_incomplete_games_withheld(self):
        f=game(1,'2026-12-01T00:00Z')
        for bad in (f[:-1], f+[f[-1]], f[:1]+f[2:], f[:-1]+[dict(f[-1],stats={'SACKS':'0.5'})],
                    f[:-1]+[dict(f[-1],team='Team C')], f[:-1]+[dict(f[-1],game='Team B at Team A')],
                    f[:-1]+[dict(f[-1],game_date='2026-12-02T00:00Z')],
                    f[:-1]+[dict(f[-1],player_id='1')]):
            self.assertFalse(prepare(archive(bad),NOW))
    def test_stale_or_missing_archive(self):
        f=game(1,'2026-12-01T00:00Z')
        self.assertFalse(prepare(archive(f,'2026-12-20T18:00Z'),NOW))
        self.assertFalse(prepare(archive(f,'2026-12-27T18:00Z'),NOW))
        self.assertFalse(prepare({'status':'ok','checked_at':NOW.isoformat(),'rows':None},NOW))
    def test_build_remains_research_only(self):
        h=archive(game(1,'2026-12-01T00:00Z')+game(2,'2026-12-08T00:00Z')+game(3,'2026-12-15T00:00Z'))
        games=[dict(id='9',start='2026-12-27T18:00Z',state='pre',home={'name':'Team B'},away={'name':'Team A'})]
        players=[dict(player='Example',player_id='1',team='Team A',market='player_reception_yds',games=5)]
        row=mod.build(games,players,NOW,history=h)[0]
        self.assertEqual(row['opponent_context']['opponent'],'Team B')
        self.assertIsNone(row['matchup_adjustment'])
        self.assertFalse(row['prediction_ready'])
        self.assertFalse(mod.build(games+games,players,NOW,history=h))
        duplicate = dict(row)
        packed = mod.pack_contexts([row, duplicate])
        self.assertEqual(len(packed), 1)
        self.assertEqual((packed[0]['event_id'],packed[0]['game_start']), ('9','2026-12-27T18:00Z'))
        self.assertNotIn('opponent_context', row)
