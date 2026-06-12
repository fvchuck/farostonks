# Faro Stonks — implementation notes & deviations from spec

Prototype: single-file `index.html` (React UMD, mobile portrait, same conventions
as the other fv prototypes). Economy math validated in `tools/ev-analysis.mjs`
and `tools/sim.mjs` (run with `node`).

## Critical fix: the payout ladder was mathematically broken as specced

The spec priced payouts off cards-remaining (1.6x at 4 cards → 3.6x at 1 card),
with positions persisting until resolution. But cards-remaining only changes
**when** a rank resolves — boom vs bust is always 50/50 — so EV is identical at
every scarcity level. Measured RTP of the spec table:

| Cards left | Spec payout | Actual RTP |
|---|---|---|
| 4 | 1.6x | **78.8%** |
| 3 | 1.9x | 93.7% |
| 2 | 2.4x | **118.6%** |
| 1 | 3.6x | **180.0%** |

Only buying longshots = infinite money. Fatal for RMG.

**Fix: market close.** A trading day is 20 rounds (40 of 52 cards dealt). At the
closing bell, unresolved positions are "delisted" and refund 25% of stake.
Scarcity now genuinely means "may never resolve before close," which makes the
longshot ladder real and precisely priceable. Payouts are computed exactly from
hypergeometric odds at a 96.5% RTP target — early-day everything is ~1.97x, and
the ladder emerges naturally as the deck burns (1-card ranks reach 3–10x late
day). This is also faro-authentic (the deal ends with the deck) and adds an
end-of-day sell-or-ride tension arc, plus a natural session length for mobile.

## Other deviations (independent judgment)

1. **Doublet = half stake returned, position closes** (spec: half survives).
   Avoids zombie positions when a doublet burns a rank to 0 cards, and is a
   cleaner mobile moment. Same house edge.
2. **Demand adjustments are multiplicative, not additive** (spec: ±0.2x flat).
   Flat adjustments break at high payouts (+0.2x on a 1.6x is huge; on 8x it's
   nothing). Multipliers: Crowded 0.85, Hot 0.93, Normal 1.0, Cold 1.02.
   Cold capped at 1.02 so the best possible entry is 96.5% × 1.02 = 98.4% RTP —
   the "buy under-demanded ranks" skill reward without ever crossing 100%.
3. **Payouts are continuous, not a 4-row table.** Priced exactly per
   (cardsLeft, deckSize, roundsLeft) then demand-adjusted. The cards-left states
   (Active/Moving/Thin/Longshot) remain as displayed labels.
4. **Sell value = continuation EV × 0.93 spread × demand multiplier**
   (slope 0.035/heat unit, clamp 0.82–1.20). Selling into strong buy pressure
   (heat ≥ 3) beats the spread — the core "sell into demand" payoff. The 7%
   spread is the house's churn edge and makes hold-vs-sell a real decision.
5. **Multiplayer is simulated with 4 bot personalities** (Dragon=momentum,
   Fox=contrarian, Whale=high roller, Turtle=scared money). Their styles are
   labeled on their avatars and they leak pre-round "tells" (75% truthful), so
   room-reading is learnable. Real multiplayer is server work, out of prototype
   scope — but the order-resolution engine is already simultaneous-submit.
6. **One buy order per round** (+ per-held-rank hold/sell/bear, max one bear).
   Keeps heat units interpretable and the mobile UI simple.
7. **Bear is a pure faro copper** — it only inverts boom/bust on one held rank
   for the round. The spec's second Bear effect (a market bonus paid on strong
   sell pressure) was cut for simplicity: one action, one meaning. ~~Initially
   shipped with the bonus~~ removed after review.
8. **English-only UI, Western color semantics** (green = up, red = down).
   The prototype targets western gatekeepers first; an earlier pass used
   Chinese market conventions (red = up) and bilingual labels — reverted.
9. **Scripted demo day.** A player's first-ever trading day uses a hand-tuned
   shoe (`DEMO_SHOE`): Aces boom R2 and Kings boom R3 (the likeliest first
   buys, top of the grid), ranks show both boom and bust sides, every rank
   moves by mid-day, and a Queen doublet lands at R15. Bot tells are 100%
   truthful (and more frequent) on the demo day so room-reading visibly works.
   After the first close (`fs_demoPlayed` in localStorage), every day is a fair
   shuffle. Demo-day card odds are identical in structure — only the order is
   predetermined — so no pricing or RTP math changes.

## Validated economics (tools/sim.mjs, 4000 days/strategy)

| Strategy | RTP |
|---|---|
| Chase crowded ranks (weak) | ~88–95% |
| Random | ~94–95% |
| Buy and hold | ~96.1–96.9% |
| Longshot-only (exploit probe) | ~96.4–98.4% |
| Cold-value buyer (best entry) | ~98.4% theoretical |
| + selling into demand | up to ~99% |

Matches the design target: weak ~95%, average ~96.5%, sharp ~98%.

## Test hooks

- `window.__fs` — drive the UI (buy/act/lock/freeze timer/state).
- `window.__engine` — pure engine functions for deterministic tests.
- `window.__fsFast = true` — 12× playback speed.

## Tuning knobs (all in CFG / demandMult / sellDemandMult in index.html)

ROUNDS, TARGET_RTP, SALVAGE, SPREAD, demand multipliers and thresholds, sell
slope, bear bonus rate/cap, payout cap, timer length.
