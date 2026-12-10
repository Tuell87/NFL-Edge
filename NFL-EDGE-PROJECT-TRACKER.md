# NFL-Edge 2.0 — Living Engineering Tracker

Updated: 2026-11-23. Repository: https://github.com/Tuell87/NFL-Edge. Mobile site: https://tuell87.github.io/NFL-Edge/.

## Current product status

**Research-only NFL player-prop analysis site. No validated betting recommendations or game-day active verification.** The site collects ESPN public game/box-score and roster-listing snapshots and optionally FanDuel odds via server-side The Odds API. Live GitHub Pages deployment checks have passed, but the newest build must be checked by commit SHA; a successful PR test does not verify a live deployment. Public roster listing is not injury clearance or game-day active status.

The project includes descriptive player baselines, chronological and season-separated yardage comparisons, held-out Brier/calibration research, opponent-context research, data-integrity gates, mobile dashboards, and read-only deployment health. No historical win rate or profit edge is established.

## Source and reliability limitations

- **Historical ESPN box scores:** Rolling recent-game collection plus independently cached 2024 and 2025 NFL season archives. Archived seasons are bounded, may have missing summaries, and are not certified complete. Never interpret a count of collected games as full schedule coverage.
- **Archives:** Reject wrong-season events and impossible counts. Cache only archives meeting coverage thresholds. Merge complete event groups without duplicates, with an 80,000-row cap. Recent sample cache is saved before archive merging, preventing stale mixed-source restoration.
- **Roster:** ESPN team listing is a point-in-time identity cross-check, **not** proof of active, injury-free, or expected playing status.
- **Odds:** The Odds API FanDuel sample covers at most two upcoming events. The event-odds collector reads each market's published update time. Missing timestamps remain unknown and fail the research freshness gate. The optional server-side key may be missing, and prices can change. No sportsbook handoff is connected.
- **Model:** Historical over probabilities and opponent-context factors are uncalibrated research. The readiness gate always sets `prediction_ready: false` and market audit `recommended: false`.
- **Evaluation:** Rolling dates and season-separated training tests are retrospective, may have incomplete selection and correlated observations. Opponent ratios can reflect usage and opponent schedule, not necessarily defensive strength.

## Current engineering priorities

1. **P0: Production correctness:** Verify latest main deployment with exact release SHA, archive coverage, data freshness, and UI smoke tests; fix deployment failures before further modeling.
2. **P0: Data identity and coverage:** Confirm ESPN roster parser against live responses, improve player/team/market reconciliation, quantify archive gaps, and avoid silent missing-data assumptions.
3. **P1: Independent availability:** Evaluate a reliable, permission-appropriate source for injury designations and official game-day inactives. Separate reported status from verified active; do not automatically promote predictions.
4. **P1: Historical market data:** Store immutable, timestamped pre-kickoff sportsbook lines and forecasts before claiming value or backtest ROI.
5. **P2: Calibration and opponent research:** Evaluate per-market, per-line, per-season Brier/log loss, MAE, uncertainty and prospective lift versus market-only baselines. Retain `research_only` until evidence is sufficient.
6. **P3: Product polish:** Consolidate old duplicate pages, improve mobile load time and accessibility, and document data contracts and collector operations.
7. **P4: Parlay simulation:** Only after independently validated single-leg probabilities and correlation models; no naive independence claims.

## Recent verified work

| PR | Outcome |
|---|---|
| #47 | Frozen pre-season opponent-model evaluation |
| #48 | 2025 ESPN archive collection and complete-game merge |
| #49 | Mobile research-readiness summary |
| #50 | Archive validation and cache integrity |
| #51 | 2024 archive and three-season research collection |
| #52 | Indexed, leakage-safe opponent-model lookups |
| #53 | Raw-history cache separation, larger merge cap, corrected coverage denominator |
| #54 | Exact deployed commit verification and stronger JSON contracts |
| #62 | FanDuel market eligibility diagnostics distinguish unsupported prop types from other join failures |
| #63 | 2025 archive restore and save cache keys aligned |
| #64–#66 | Five-tab homepage, compact player statistics, and deduplicated Research links |

All listed PRs passed pull-request CI and were merged. Live deployment is verified separately through the Pages workflow.

The FanDuel odds page displays 20 selections per page, with player and market filters, feed and bookmaker timestamps, and a game-started label for past kickoff times.

### Scoreboard and FanDuel coverage

Release `5969347` published 118 outcomes. The audit filtered 56 anytime touchdown selections and 31 unders, then rejected all 31 supported overs at the freshness check. The published outcome timestamps were all missing. [The Odds API event-odds schema](https://the-odds-api.com/liveapi/guides/v4/index.html#get-event-odds) places `last_update` on each market. The collector now reads that field. A fresh timestamp only clears the freshness check. Player identity, teams and sufficient historical samples are still required.

Release `3e380f4` restored timestamps for all 118 outcomes and made 17 of 31 supported overs eligible for research comparison. All 14 remaining selections were from Packers–Rams, a game beyond the default ESPN scoreboard week. The scoreboard collector now uses ESPN calendar metadata to include pregame events from the next listed week with one additional request. The current scoreboard remains available if the next-week request fails.

The expanded matchup feed uses 20 results per page with full-dataset filters. Deployment smoke checks cover the odds, matchups and market audit pages, including the published odds JSON contract.

### Historical schedule coverage

On 2026-11-23, the live history snapshot matched 285 of 285 completed regular-season and playoff games for each of 2024 and 2025 using the ESPN IDs in the separately published [nflverse schedule](https://github.com/nflverse/nfldata/blob/master/data/games.csv). This verifies game presence against that snapshot. Player-stat completeness and future scheduled runs require separate checks. The README documents how to repeat the audit.

After expanding the schedule, 112 of 380 matchup records missing from their historical team roster appeared under exactly one other roster by stable ESPN player ID. The matchup builder now uses that current listing when both teams have fresh snapshots. It excludes conflicting multi-team listings and discloses the team source in the matchup details.

## Project structure

- `.github/workflows/pages.yml` — CI, ESPN/odds collection, data evaluation, safety gates, static Pages publishing and live checks.
- `scripts/fetch_*.py` — bounded source collectors; `scripts/check_season_archive.py` and `scripts/merge_season_archive.py` validate and combine seasons.
- `scripts/build_*.py`, `scripts/evaluate_*.py` — descriptive stats, matchup joins, calibration and research-only comparisons.
- `scripts/check_data_contracts.py`, `scripts/check_generated_health.py`, `scripts/check_live_pages.py` — build and deployed-site safety checks.
- `tests/` — Python offline regression tests and Node UI smoke tests.
- `index.html` — game-day homepage; `dashboard.html` — read-only GitHub command center; other HTML pages are focused research views.
- `data/*.json` — generated in GitHub Actions, not hand-edited model outputs.

## Workflow and acceptance criteria

For each change: inspect current code, add tests for the failure, create a branch and PR, require successful verify CI, squash merge, then verify the actual main-branch deployment and published commit. Never report PR success as production success. Keep release notes and this tracker current. Avoid claiming that an injury/roster source proves player participation or that retrospective accuracy establishes betting profitability.

## User review needed

- Whether to remove the legacy 134 KB `nfl-edge-terminal.html`, `home-next.html`, and demo pages after preserving any desired features.
- Whether to pay for broader historical odds, injury/inactives and player-opportunity data.
- Which specific prop markets and sportsbooks to prioritize once trustworthy inputs exist.

## Algorithm Lab V2 development record · December 10, 2026

**Decision: retain the existing production engine.** Branch `feature/algorithm-lab-v2` starts at main `6531a2a` (PR #95). Baseline: static release check passed, 164 Python tests and 114 Node tests passed. The preexisting app has bounded event-level four-book TD requests, a PropLine FanDuel fallback, empirical yardage estimates, roster/injury and opponent context, and chronological evaluation. Earlier tracker descriptions of the two-event limit refer to full-market coverage. Current limits are eight events within 12 hours and up to two full prop boards.

| Milestone | Implemented | Outstanding acceptance criteria |
|---|---|---|
| 1. Quote capture | Optional server-side lab collection keeps individual outcomes and market timestamps. FanDuel, DraftKings, BetMGM, Caesars (provider key williamhill_us), BetRivers requested subject to quota and availability. | Observe live event coverage, two-sided quote rates and book-specific naming. Preserve snapshot series before testing realized returns. |
| 2. Independent shadow forecast | Pregame schedule, dated box scores and fresh unique roster IDs generate sorted offensive TD estimates and yardage-over probabilities with no odds dependency. Source timestamp/status, game, player, sample size, injury report, book-level EV and paired-price consensus accompany forecasts. | Establish active status, complete all-type TD outcomes and stable participation denominators. Validate fair-price comparisons and measure performance across seasons. |
| 3. Context and intelligence | Reuse existing ESPN reported injuries and TD opportunity history. Optional ESPN NFL RSS digest records timestamps, editorial provenance, duplicate story IDs and unconfirmed headline wording. All items require human interpretation. | Ingest timestamped transactions, participation/snap counts, red-zone play-by-play and coaching/play-caller changes. Verify legal access to team/league announcements and social posts. Track original attribution, cross-outlet duplication and historical reliability by claim type before assigning learned credibility scores or changing forecasts. |
| 4. Paired evaluation | Forward-only weekly replay and frozen pregame yardage settlement report Brier, log loss, threshold accuracy and five calibration bins. Same observations in both engines. | Validate TD settlement, confidence intervals clustered by game/player, recalibration on a distinct training period, and an untouched final test. Review mobile output and rollback before any release. |

**Evidence.** A real-data replay used the 2025 nflverse regular-season weekly CSV, SHA-256 `f7b117394e1435efd368e31ed8a83fe14188c4f96d886b0e8930d986bb75bc1b`. Weeks 13–18 scored 1,787 player-games per market/threshold. The existing expanding-history Beta(2,2) estimator beat the eight-game V2 variant on Brier and log loss across all eight market/threshold pairs. At 49.5 receiving yards Brier was 0.10553 existing and 0.11045 V2. At 49.5 rushing yards it was 0.06112 and 0.06835. Inputs use only earlier weeks for each estimate. The release contains retrospective corrections and the evaluated population is skill-position players with reported statistics. These results describe fixed thresholds conditional on observation. They do not measure returns at historical book lines. [nflverse weekly data](https://github.com/nflverse/nflverse-data/releases/tag/stats_player)

**Operational blocker.** Pages run 48664169084 passed verification, then deploy-pages reported that uploaded artifact github-pages-1 was missing. GitHub currently lists that artifact. The preceding successful deployment verified the same main SHA. Direct live SHA verification from this Cloud environment requires access to tuell87.github.io. Owner approval is required to retry a production deployment. [Failed deployment](https://github.com/Tuell87/NFL-Edge/actions/runs/48664169084) · [Earlier successful deployment](https://github.com/Tuell87/NFL-Edge/actions/runs/48460707960)

### Running the lab

From the repository root, use the existing generated `data/history.json`, `games.json` and `rosters.json` snapshots, optionally `td_context.json`. History, roster and schedule snapshots must be at most 24 hours old and known when forecasts are issued. Missing inputs produce an empty research report with coverage diagnostics. Report files are exclusive-create. Use a new snapshot path per capture.

```sh
python3 scripts/algorithm_lab.py data shadow.json
python3 scripts/score_shadow.py shadow.json later/data/history.json
python3 scripts/evaluate_lab.py stats_player_week_2025.csv 2025
```

Optional: run `python3 scripts/collect_lab_odds.py data/lab_odds.json` with the existing server-side ODDS_API_KEY and a new output path before creating a report. Use an empty directory per capture or archive the old inputs first. This uses the existing free-tier budget, reserve and cap. Avoid concurrent runs with the production collector on a shared key. Without a key the collector records missing coverage. With only one outcome side, fair probability is unknown. With paired opposite sides at the same book, line and timestamp, normalize implied probabilities to sum to one. Multi-book consensus requires at least two usable books. Offers rank by payout. Model EV is conditional on participation, a settled binary outcome and the quoted payout. Yardage excludes integer lines with possible pushes. The anytime TD estimate uses observed offensive rushing/receiving scores and misses return/recovery scores. It is a research proxy for the book market. Reported OUT/IR from fresh game-specific context excludes the player. Other injury reports are annotations.

The feature-branch push workflow reads existing published inputs and archives reports independently for 90 days. It uses no odds credentials or production deployment permissions. Keep downloaded snapshots for longer studies. Reverting the lab change or discontinuing the branch workflow rolls back the experiment. Production continues to use its existing data and pages.

| Network dependency | Purpose and limits |
|---|---|
| tuell87.github.io | Read published JSON and release provenance. Generated coverage varies by run. |
| site.api.espn.com | Existing public scoreboard, roster and box-score collectors. Responses may omit players, injuries or games. |
| api.the-odds-api.com | Optional server-side event and odds requests. Historical odds and expanded coverage may require a different plan. |
| api.prop-line.com | Existing optional server-side FanDuel fallback. Independent lab collector currently uses The Odds API. |
| www.espn.com | Optional `python3 scripts/lab_news.py news.json` reads the public NFL newsroom RSS feed. Source tier describes provenance, not a measured truth probability. |
| github.com, release-assets.githubusercontent.com | Download public nflverse player-week releases and retain the input checksum with evaluation results. |

**Opportunity-data follow-up.** The offline nflverse context importer now handles observed offensive snap counts, red-zone rushes and targets, defensive red-zone plays faced, and team pass/run counts under each recorded head coach. A 2025 regular-season run through week 12 found 21,598 eligible plays, 1,645 player-game red-zone records and 16,635 player-game snap counts. Reproduce with `python3 scripts/lab_opportunities.py play_by_play_2025.csv.gz snap_counts_2025.csv 2025 12`. Output contains source file digests. Player IDs stay in the source GSIS or PFR namespace until a verified ESPN crosswalk and point-in-time snapshots are available. Head coach attribution describes team tendencies and does not identify the individual play caller. Missing records are unknown. [Play-by-play releases](https://github.com/nflverse/nflverse-data/releases/tag/pbp) · [Snap count releases](https://github.com/nflverse/nflverse-data/releases/tag/snap_counts)

When a dedicated lab odds capture is absent, the shadow runner uses the existing published FanDuel snapshot if available. Each branch run archives the report, live release metadata and optional newsroom digest together. The job notice records coverage. Release checks on the first pushed commit 54299ca passed on GitHub, including the branch shadow job and both PR verify jobs. The PR deployment job skipped as intended.

**Roster and source provenance follow-up.** Compare two archived roster files with `python3 scripts/lab_roster_changes.py before.json after.json`. Only teams with successful listings in both snapshots contribute additions/removals. A listing change is evidence for review, not proof of a transaction. The news collector optionally accepts `--league-handle` with a DNS-backed nfl.com Bluesky handle. It uses the public endpoint public.api.bsky.app, accepts original matching-author posts only, deduplicates by stable post URI, and retains publication/index timestamps. Scores are ordinal provenance (3 for a matching league-domain author, 2 for the named newsroom). They are not empirically calibrated reliability. Unknown authors are excluded. No league handle is assumed configured. Real account coverage, source corroboration and first-party team-domain onboarding remain open.

**Calibration and shadow evidence.** Optional `--previous-season-csv stats_player_week_2024.csv` fits separate five-bin calibrators for each engine, market and line on earlier-season walk-forward forecasts. It shrinks small bins toward the issued probability with weight 20. The 2024 input SHA-256 was `6c31b380a3bce9adada93cad353d92a0aa7b6e49d7b59d6fe5409f00abfef68f`. On the same 2025 holdout, calibrated 49.5-yard Brier scores were 0.09631 existing versus 0.09491 V2 for receiving, and 0.04776 versus 0.04820 for rushing. This additional analysis followed inspection of the raw replay; reserve a new period for model selection and promotion. The online shadow runner continues to emit raw forecasts. [Shadow run 48674368702](https://github.com/Tuell87/NFL-Edge/actions/runs/48674368702) independently read live SHA 6531a2a and archived 6,485 pregame forecasts, 193 with a matching published price, and 25 newsroom items. The staged PR leaves the Pages deployment skipped. Subsequent settlement needs completed games and a later history snapshot.

**Feed reliability.** Two successive shadow runs each archived 6,485 forecasts including 193 priced forecasts, while ESPN RSS went from 25 recent reports to unavailable. News collection now retries transient transport and gateway failures once and records a sanitized failure code. News availability has no effect on the model. The live release matched main in both runs. Historical branches for PRs #4 and #5 are documented as superseded by merged PR #55.
