# NFL Edge game-day acceptance

This is a research tool and a calculator, not a recommendation service. Do not change the production model or promote the shadow model as part of this work.

| Area | Must pass before publishing |
| --- | --- |
| Coverage | Distinguish outside window, not requested, failed, valid-empty, stale, and unknown. A first-request 429 must not imply that a second, unattempted game returned empty. A TD fallback must never imply receiving/rushing availability or erase the primary error. Do not join providers by coincidentally equal IDs. |
| Quote and price labels | Separate bookmaker, data provider, market update or outcome observation, and snapshot time. Unknown timestamps stay unknown. A quote that ages out or passes kickoff is historical, not an active selection. |
| Calculator | Manual payouts are arithmetic only. Do not give combined odds as a book quote without its exact manually supplied price; invalidate it when the selection changes. No “estimated hit chance” from multiplying prices or mixing implied probabilities with empirical estimates. |
| Forecast Scorecard | Show issued, priced, exactly matched, and settled separately; report missing data and eligibility reasons. Only settle verified final events after a verified pre-kickoff capture. Missing stats do not mean zero, inactive, or void. Do not treat touchdown forecasts as gradeable yardage. |
| Publication | Verify the intended workflow run and build attempt, and hash the staged files. Reject a wholly old same-commit release and mixed old/new files; keep data contracts and research flags. A green workflow badge alone is not evidence. |
| Phone | From Games, open one matchup and find kickoff, availability status, price availability, and recent usage. Return to the original filter/list position. Confirm no sideways scrolling and that focused controls remain reachable above bottom navigation at narrow widths. Test an expired link and an unpriced game. |

Use offline and synthetic fixtures first. An actual iPhone Safari check and exact live deployment verification are separate from the pull request's checks. No new paid collection or live workflow experiment is needed to prove these cases.
