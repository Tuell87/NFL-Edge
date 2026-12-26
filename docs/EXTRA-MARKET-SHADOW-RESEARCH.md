# New-market shadow research — December 26, 2026 UTC

**Research only; not a published forecast or betting recommendation.** This
standalone evaluator is deliberately absent from the Pages data workflow and
does not modify the live Workbench or production readiness flags. It never
requests odds, writes provider keys, or fetches paid data.

## What is measurable today

The existing deployed history contract contains final observed category
box-score rows. It has enough *observed* rows to replay receptions, receiving
targets, rushing attempts, passing yards, attempts, completions, passing
touchdowns, and interceptions thrown at illustrative half-unit thresholds.
Passing attempts/completions come from the explicit ESPN `C/ATT` pair; passing
touchdowns are **not** anytime touchdowns. No player missing from a category
is assigned a zero, even if present in another category. A valid explicit
zero is an observation. This is conditional on appearing in that stat category,
not proof of roster or betting eligibility.

## Reproduce locally

Use a local copy of the public NFL Edge `data/history.json` snapshot. No
provider access is required to run the evaluator. Example:

```sh
python3 scripts/evaluate_extra_markets_shadow.py --history /path/to/history.json --output /tmp/extra-market-shadow.json
python3 -m unittest discover -s tests -p test_extra_markets_shadow.py
```

The default holdout starts **September 1, 2026 UTC**. Supplying a different
cutoff is useful for a separate experiment, not a license to choose whichever
holdout gives the best score. No history snapshot or generated report is
committed or uploaded. The CLI prints research aggregates only; no individual
upcoming-game predictions.

Method: fixed half-unit thresholds (no books or pushes), expanding
player-history Beta(2,2) empirical threshold-frequency baseline; candidate
uses at most the eight most recent eligible player-game observations and
shrinks toward a four-observation pooled prior estimated and frozen before the
holdout. A frozen population-only reference is also reported. Both models
require the same five eligible prior player games, and score **the identical**
held-out player-game/threshold observations. The replay allows earlier
holdout game outcomes only when outside the embargo. Both the target UTC
calendar date and immediately preceding UTC date are excluded from prior
history; the pool excludes the same embargo before the holdout boundary.
This avoids same-day or adjacent-day overlap, but the source has no archived
final-publication/as-of timestamp: chronological replay is **not** proof of
historical pregame information availability.

Rows with missing identity/time/stat, contradictory stat pairs, conflicting
duplicate event/player/category records, inconsistent event start or player
team are rejected, not filled with zeros. Source lacks exact regular/postseason
game-type metadata: conservatively allow only September–February calendar
dates to exclude spring/summer and observed August preseason-like records.
That filter does not certify official regular-season eligibility. No model
or comparison threshold was chosen based on the resulting holdout metrics.

## Actual bounded replay

- Input: [existing NFL Edge history JSON](https://tuell87.github.io/NFL-Edge/data/history.json);
  live release before and after retrieval `cfc40a8190d451d2cc2648d1bc19a02a04c65c43`.
- History snapshot checked at `2026-12-26T02:48:46.204200+00:00`,
  67,528 rows in 826 games. SHA-256
  `7dbdc3673a869b31220c10e4694d01d63e163e01ea0eddf2cebfc06891851aba`.
  The rotating URL may serve a newer snapshot later; compare its hash.
- Target-category valid rows: 22,302. Calendar filter excluded 1,280
  category rows across 32 August 2026 games and retained 21,022 eligible rows.
  An initial exploratory replay before this source eligibility check is not
  the final cohort. No production changes or model promotion result.
- Final holdout covers 224 distinct events and 63 UTC dates for each market's
  matched evaluated cohort. Rows are explicit observed stat category entries;
  shared player-games across markets are not additive.

| Market | Eligible observed rows | Held-out rows before prior-game requirement | Paired player-games per threshold | Candidate lower Brier | Candidate lower log loss | Candidate lower both |
|---|---:|---:|---:|---:|---:|---:|
| Receptions | 12,584 | 3,587 | 3,114 | 3/3 | 3/3 | 3/3 |
| Receiving targets | 12,584 | 3,587 | 3,114 | 4/4 | 3/4 | 3/4 |
| Rushing attempts | 6,508 | 1,794 | 1,512 | 3/4 | 3/4 | 3/4 |
| Passing yards | 1,930 | 534 | 471 | 0/4 | 0/4 | 0/4 |
| Passing attempts | 1,930 | 534 | 471 | 1/3 | 1/3 | 1/3 |
| Passing completions | 1,930 | 534 | 471 | 1/4 | 1/4 | 1/4 |
| Passing touchdowns | 1,930 | 534 | 471 | 1/3 | 0/3 | 0/3 |
| Interceptions thrown | 1,930 | 534 | 471 | 1/2 | 0/2 | 0/2 |

Candidate lower Brier 14/27, log loss 11/27, both 11/27. These are
**threshold comparisons, not successful wagers or independent statistical
trials**. Example receptions over 5.5 (3,114 observed player-games) Brier
0.093652 → 0.088576, log loss 0.327157 → 0.301818. Passing yards over 199.5
(471 observed player-games) Brier 0.233597 → 0.235632, log loss
0.660092 → 0.666484. Lower is better for both metrics. The candidate is mixed,
with weaker quarterback metrics, and not a model winner that should be
promoted. The report also contains counts, observed rates, frozen pooled
reference, exclusions, and separate per-threshold five-bin reliability
statistics; bins are descriptive and correlated, not confidence intervals
or proof of calibration.

## Next evidence gates

1. Verify official event type, game-day participation/availability,
   opportunities and exact stat category contract. A roster listing alone
   is insufficient.
2. Capture prospective pre-kickoff time-stamped quotes and predictions for
   all eligible offered players at exact lines and sides; keep all outcomes
   including pushes where applicable, voids and unknown/missing official
   outcomes. The fixed half-lines here do not implement sportsbook settlement.
3. Compare paired Brier/log loss and reliability by market and line with
   an independent baseline and genuine exact-market prices when licensed;
   quantify sample size, correlations and uncertainty before model selection.
   Promotion remains disabled unless a separate release gate is reviewed.
4. Only after reliable single-market probability evidence and actual quoted
   prices can expected value be evaluated; joint same-game/parlay values
   also require dependence/price evidence. No guarantee of outcomes.

No new API costs, deployment, real wagering, injury/availability claims, or
implied sportsbook odds were involved. The original yardage V1/V2 evaluation
remains unchanged.
