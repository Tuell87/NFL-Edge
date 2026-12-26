# NFL Edge — all-market decision roadmap

Project owner: @Tuell87. Research and implementation review, December 26, 2026 UTC.

## What the app can honestly show now

The inspected production snapshot (odds update 2026-12-26 02:48:44 UTC) contained
319 anytime-touchdown player prices across 12 events via PropLine (FanDuel prices)
and 90 separate game-market prices (moneyline, spread, total) via The Odds API.
It contained no published player yardage, reception or passing quotes in that
snapshot. Coverage outside the collector window or unsupported by a provider is
not proof of a missing sportsbook market. A recent snapshot is not a live
executable price. The deployed history reported 826 games and 67,528 rows; roster
listings for all 32 teams do not establish active status. Prediction readiness
remains false.

## Release sequence and gates

1. **Live game-day evidence.** Current per-player reported statistics, threshold
   watchlines and corrections, game time, source, final-vs-live status. Never
   infer absent statistics as zero or present progress as chance of winning.
   Exact-selection price comparison: game/side/player, market, line and
   settlement terms must match. Distinguish hypothetical payout and
   break-even probability from true hit probability.
2. **More market coverage.** Preserve exact event/team/player identity, period,
   market, line and side, source/book and quote time. Prioritize team totals
   and period markets, passing yards/attempts/completions/TD/interceptions,
   rushing yards/attempts, receptions/receiving yards, and combo or alternate
   lines. Later add longest-play, kicking, defense and first/last TD only
   when feed and official statistic definitions are established. A missing
   market is unpriced, never a zero or inferred quote. Compare identical
   selections across books, and display different lines as a distinct ladder,
   not competing prices for the same outcome. Require per-market source and
   freshness fixtures, one real authorized sample, and coverage accounting.
3. **Prop models, tested before exposure.** Keep the current yardage baseline
   and shadow alternatives. Train candidate count/role/efficiency distributions
   on chronologically earlier observed games, strictly separate calibration
   and holdout windows, and show sample size and missing/excluded reasons.
   Compare Brier and log loss, calibration reliability by market and threshold,
   MAE for continuous values, and paired results vs current/market baselines.
   Receptions, rush/target/pass attempts, completions, pass TD/interceptions
   and yards are distinct markets; passing TD must never count as the passer's
   anytime scoring TD. Actual prospective timestamped quotes and verified
   availability are mandatory before market-value or return claims.
4. **In-game remaining-stat model.** Replay earlier games at Q1/half/Q3 and
   historical cutoff times using only state then available. Estimate remaining
   opportunities conditional on score, time and usage; compare to pace
   baselines and prospective snapshots. Game state alone cannot verify that
   a player is active or healthy. No production promotion until independently
   calibrated; observed live stats can be shown without a forecast.
5. **Combinations and bankroll scenario tools.** Support exact real combined
   quote, stake, profit boosts, round-robin total stake and outcome matrix,
   push/void terms and duplicate or incompatible legs. Do not multiply
   correlated same-game probabilities. Model joint game/role effects and
   validate out of sample against real combination quotes before reporting
   any modeled parlay value. No automated wagers.

## Data and economics

- [The Odds API NFL page](https://the-odds-api.com/sports/nfl-odds.html)
  describes a 500-credit/month free plan. Props have game/market/region
  costs; historical odds data are paid. No unbounded polling or new spend.
  [Market key reference](https://the-odds-api.com/sports-odds-data/betting-markets.html)
  distinguishes alternate and period markets.
- [PropLine pricing](https://prop-line.com/pricing), [docs](https://prop-line.com/docs),
  and [terms](https://prop-line.com/terms): advertised free current quotes,
  but historical/graded prop and SGP quote features are paid. Existing bounded
  data path is not proof of blanket rights or broad feed coverage. Review
  redistributability before any expansion or bulk archival; provider keys
  remain server-side. Verify exact source, market, quote and terms rather
  than promising integration.
- [nflverse releases and licenses](https://github.com/nflverse) /
  [data schedule](https://nflreadr.nflverse.com/articles/nflverse_data_schedule.html):
  use suitable attributed historical data for offline research, not a live
  quote feed. Check individual dataset licenses, limitations and lag.
  [Expected opportunities dictionary](https://nflreadr.nflverse.com/articles/dictionary_ff_opportunity.html)
  includes passing/rushing/receiving TD definitions: never conflate with
  sportsbook anytime scorer settlements.
- [Probability calibration reference](https://scikit-learn.org/stable/modules/calibration):
  calibration requires data independent of model fitting. Good historical
  calibration alone does not imply a profitable wager.

## Product rule

The game-day entry point should lead with the game, a clear current stat, the
exact question/line, and fresh or missing evidence. Distinguish highest
independently estimated hit chance, lowest break-even price and expected-value
analysis. When verified odds, trustworthy probabilities or joint outcomes are
unavailable, the answer is **not established**, not a manufactured pick.
