# Ask NFL Edge | @Tuell87

George's request, Dec 27: ask the app in ordinary language for today's most likely anytime touchdown scorers and separate top 3, 4, 5 and 6 shortlists.

## First increment

Workbench → Ask NFL Edge. Type a supported question or use the one-tap example. The matcher runs locally, without an LLM, credentials, paid calls, or transmitting questions. Today means Eastern Time; only verified future kickoff games are considered. Schedule updates must be within 15 minutes, price snapshots/individual quote timestamps within two hours, by default (the explicit last-published-snapshot view allows up to 24 hours and is visibly historical), and identity must reconcile to the existing ESPN/quote contract. Only FanDuel Yes prices are ranked (shorter price first); conflicts and explicit adverse injury statuses from exact, recent ESPN context are excluded. The input field and example don't change the calculator or place wagers. Each row includes game, individual price, implied break-even, quote source/time, and descriptive scoring context when present. Missing coverage and incomplete lists are visible; no predicted probability, optimized parlay, combined payout, implied joint probability or guaranteed active status is asserted. The user should verify official inactives and the current sportsbook price.

This is not yet the requested full model-driven answer. Current published prices contain bookmaker margin; individual odds are not a calibrated forecast. The existing TD research heuristic is experimental and cannot be silently promoted. A future increment should use prospectively timestamped, calibrated models, explicit confirmed availability, comparable multi-book prices and missingness-aware coverage. Support team/game scoping, other prop markets and dates only when exact parser scope and relevant feeds can be verified. For parlay ranking, require observed combined quotes and validated joint probabilities including same-game dependencies.

## Gates

Local test coverage: supported and rejected questions, ET date boundaries, multi-size lists, stale and started games, disputed odds and sportsbook mismatches, adverse injury context, exact provider identity, no silent fallback, never mutating the calculator. Hosted phone-width suite must exercise actual Workbench DOM and expiring rankings. Physical iPhone, live prices and official active status remain separate verification gaps.
