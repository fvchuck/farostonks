// EV analysis for Faro Stonks pricing.
//
// Question 1: under the spec as written (positions persist until resolution,
// no expiry), what is the RTP of each payout tier?
//
// Question 2: with a "market close" (day ends after R rounds, unresolved
// positions expire at salvage), what are FAIR payouts per (cardsLeft, roundsLeft)?
//
// Model: deck of N cards, k of our rank remain. Each round reveals 2 cards
// without replacement (bust card, boom card).
//   doublet  : both our rank  -> half stake returned, position closes
//   boom only: pays locked payout p
//   bust only: stake lost
//   neither  : carry to next round
//   expiry   : salvage fraction s of stake

const C2 = n => (n * (n - 1)) / 2;

// Returns {W: P(boom-only win), D: P(doublet), L: P(bust-only), X: P(expire)}
// over the remaining horizon of R rounds.
function outcomeProbs(k, N, R, memo = new Map()) {
  const key = `${k},${N},${R}`;
  if (memo.has(key)) return memo.get(key);
  let res;
  if (R === 0 || N < 2 || k <= 0) {
    res = { W: 0, D: 0, L: 0, X: 1 };
  } else {
    const tot = C2(N);
    const pD = k >= 2 ? C2(k) / tot : 0;
    const pOne = (k * (N - k)) / tot; // exactly one of ours, 50/50 boom/bust
    const pNone = C2(N - k) / tot;
    const next = outcomeProbs(k, N - 2, R - 1, memo);
    res = {
      W: pOne / 2 + pNone * next.W,
      D: pD + pNone * next.D,
      L: pOne / 2 + pNone * next.L,
      X: pNone * next.X,
    };
  }
  memo.set(key, res);
  return res;
}

// RTP of a position bought at payout p, salvage s on expiry.
const rtp = (k, N, R, p, s) => {
  const { W, D, X } = outcomeProbs(k, N, R);
  return W * p + D * 0.5 + X * s;
};
// Fair payout for target RTP t.
const fairPayout = (k, N, R, t, s) => {
  const { W, D, X } = outcomeProbs(k, N, R);
  return (t - D * 0.5 - X * s) / W;
};

console.log('=== Q1: spec as written (no expiry, hold to resolution) ===');
console.log('Effectively R=infinity (play deck to exhaustion). N=52 start.');
const SPEC = [[4, 1.6], [3, 1.9], [2, 2.4], [1, 3.6]];
for (const [k, p] of SPEC) {
  // R = 26 rounds exhausts a 52-card deck -> X ~ 0
  console.log(`  k=${k} payout ${p}x  -> RTP ${(rtp(k, 52, 26, p, 0) * 100).toFixed(1)}%`);
}

console.log('\n=== Q2: with market close. Day = 20 rounds, 52-card deck, salvage 0 ===');
console.log('Fair payout at 96.5% RTP by (cardsLeft k, roundsLeft R):');
const header = ['k\\R', 20, 16, 12, 8, 5, 3, 2, 1];
console.log(header.map(h => String(h).padStart(7)).join(''));
for (let k = 4; k >= 1; k--) {
  const row = [`k=${k}`.padStart(7)];
  for (const R of [20, 16, 12, 8, 5, 3, 2, 1]) {
    const N = 52 - 2 * (20 - R); // deck size at that point in the day
    if (N < k) { row.push('   -'.padStart(7)); continue; }
    const p = fairPayout(k, N, R, 0.965, 0);
    row.push(p.toFixed(2).padStart(7));
  }
  console.log(row.join(''));
}

console.log('\nSame with salvage 0.25:');
console.log(header.map(h => String(h).padStart(7)).join(''));
for (let k = 4; k >= 1; k--) {
  const row = [`k=${k}`.padStart(7)];
  for (const R of [20, 16, 12, 8, 5, 3, 2, 1]) {
    const N = 52 - 2 * (20 - R);
    if (N < k) { row.push('   -'.padStart(7)); continue; }
    const p = fairPayout(k, N, R, 0.965, 0.25);
    row.push(p.toFixed(2).padStart(7));
  }
  console.log(row.join(''));
}
