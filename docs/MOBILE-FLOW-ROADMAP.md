# Mobile flow roadmap

Goal: reduce re-entry and keep the primary workflow coherent: Games → choose a player/stat → compare an available price → track reported stats. Research remains reachable without interrupting routine use.

## Current proposal (not published until approved)
- Consistent Games, Players, Workbench, More navigation on legacy pages; retain prior addresses and hash destinations.
- Surface the Workbench, collapse secondary odds tools and link directly to boosts.
- Pin exact game/player/stat thresholds before kickoff and retain them within the same browser; no account or cross-device sync. Roster listings are identity evidence, not active status. Unknown or stale stats are not treated as zero. Watchlines are not wagers or settlement.

## Next: context-preserving game workflow
- Carry exact ESPN event identity, teams and kickoff from a game to the Workbench. Provide a return to the same game, not just the general list.
- Keep current stats accessible during live games; do not represent pregame quotes as live offers.
- Acceptance: scheduled game → Workbench → same game; distinct repeated matchups remain distinct; return filters restored; ambiguous identity never auto-binds; live/final state clear.

## Next: one game and market selection path
- Select from the verified schedule even when the current quote feed has no usable price, with a clear unpriced state.
- Show a player picker only for player markets. Offer a matching published quote or an explicitly entered exact line and price. Keep same-market, event, side, line and settlement checks.
- Acceptance: schedule succeeds but odds fail; a game remains selectable, no fake price; changing event/market clears incompatible state; team markets need no player; unknown or ambiguous player identity cannot become a quoted selection. No inferred combined odds, prediction or settlement.

These are separate reviewable changes. Adjust priorities after George shows the areas that confuse him; keep legacy navigation until tests establish a safe transition. Maintain zero incremental spend and retain the current production prediction safety gate.
