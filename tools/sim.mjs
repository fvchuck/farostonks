// Faro Stonks economy simulator.
// Mirrors the pricing/resolution math that ships in index.html.
// Validates: (1) unit math (blending, resolution), (2) strategy RTPs across
// many simulated days — no strategy should exceed ~99% RTP, weak play ~95%.

// ---------- pricing core (identical to game) ----------
const C2 = n => (n * (n - 1)) / 2;
const memo = new Map();
function outcomeProbs(k, N, R) {
  const key = k * 10000 + N * 100 + R;
  if (memo.has(key)) return memo.get(key);
  let res;
  if (R === 0 || N < 2 || k <= 0) res = { W: 0, D: 0, L: 0, X: 1 };
  else {
    const tot = C2(N);
    const pD = k >= 2 ? C2(k) / tot : 0;
    const pOne = (k * (N - k)) / tot;
    const pNone = C2(N - k) / tot;
    const nx = outcomeProbs(k, N - 2, R - 1);
    res = {
      W: pOne / 2 + pNone * nx.W,
      D: pD + pNone * nx.D,
      L: pOne / 2 + pNone * nx.L,
      X: pNone * nx.X,
    };
  }
  memo.set(key, res);
  return res;
}

const CFG = {
  ROUNDS: 15,           // rounds per trading day (2 cards flip per round = 30 cards)
  DECK: 40,             // 40 of 52 dealt (12 burned at open); 30 flip over 15 rounds, ~10 die at the bell
  TABLE: 14,            // bot seats creating heat noise (matches game)
  TARGET_RTP: 0.965,    // house pricing target on buys
  SALVAGE: 0.25,        // refund on positions still open at close — the expiry risk behind longshot pricing
  SPREAD: 0.93,         // sell value = continuation EV x spread
  // demand → buy payout multiplier (heat = recent net buy pressure units)
  demandMult(heat) {
    if (heat >= 5) return 0.85;   // Crowded
    if (heat >= 2) return 0.93;   // Hot
    if (heat <= -2) return 1.02;  // Cold (96.5% x 1.02 = 98.4% — best entry in game, safely < 100%)
    return 1.0;                   // Normal
  },
  // demand → sell value multiplier. Steep enough that selling into real buy
  // pressure (heat >= 3) beats the spread — that's the core skill payoff.
  sellDemandMult(heat) {
    return Math.max(0.82, Math.min(1.20, 1 + heat * 0.035));
  },
  PAYOUT_CAP: 12,
};

function basePayout(k, N, R) {
  const { W, D, X } = outcomeProbs(k, N, R);
  if (W <= 0) return 0;
  const p = (CFG.TARGET_RTP - D * 0.5 - X * CFG.SALVAGE) / W;
  return Math.min(CFG.PAYOUT_CAP, Math.max(1.05, p));
}
function buyPayout(k, N, R, heat) {
  return Math.min(CFG.PAYOUT_CAP, basePayout(k, N, R) * CFG.demandMult(heat));
}
function continuationEV(k, N, R, lockedPayout) {
  const { W, D, X } = outcomeProbs(k, N, R);
  return W * lockedPayout + D * 0.5 + X * CFG.SALVAGE;
}
function sellValue(k, N, R, lockedPayout, heat) {
  return continuationEV(k, N, R, lockedPayout) * CFG.SPREAD * CFG.sellDemandMult(heat);
}
function blend(pos, stake, payout) {
  if (!pos) return { stake, payout };
  const t = pos.stake + stake;
  return { stake: t, payout: (pos.stake * pos.payout + stake * payout) / t };
}

// ---------- unit checks ----------
function assertClose(name, got, want, eps = 1e-9) {
  if (Math.abs(got - want) > eps) { console.error(`FAIL ${name}: got ${got}, want ${want}`); process.exitCode = 1; }
  else console.log(`ok   ${name}`);
}
assertClose('blend 10@2.0 + 10@1.6 = 20@1.8', blend({ stake: 10, payout: 2.0 }, 10, 1.6).payout, 1.8);
{
  const { W, D, L, X } = outcomeProbs(2, 4, 2);
  assertClose('probs sum to 1', W + D + L + X, 1);
}
assertClose('k=0 never wins', outcomeProbs(0, 40, 10).W, 0);

// ---------- full-day simulation ----------
function shuffle(a, rng) {
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
function mulberry32(seed) {
  return () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// Strategies: each returns {buys:[{rank,stake}], sells:[rank], bears:[rank]}
// given visible market state BEFORE orders are revealed.
const STRATS = {
  // weak: chases heat, buys crowded ranks, panic-sells coldness
  chaser(st, me, rng) {
    const hot = st.ranks.filter(r => r.k > 0 && st.heat[r.id] >= 2);
    const buys = hot.length && rng() < 0.7 ? [{ rank: hot[Math.floor(rng() * hot.length)].id, stake: 25 }] : [];
    const sells = Object.keys(me.pos).filter(id => st.heat[id] <= -2 && rng() < 0.6).map(Number);
    return { buys, sells, bears: [] };
  },
  // weak: pure random
  random(st, me, rng) {
    const live = st.ranks.filter(r => r.k > 0);
    const buys = rng() < 0.5 && live.length ? [{ rank: live[Math.floor(rng() * live.length)].id, stake: 25 }] : [];
    const sells = Object.keys(me.pos).filter(() => rng() < 0.15).map(Number);
    return { buys, sells, bears: [] };
  },
  // exploit probe: only buys Cold ranks (max payout bonus)
  coldFarmer(st, me, rng) {
    const cold = st.ranks.filter(r => r.k > 0 && st.heat[r.id] <= -2);
    const buys = cold.length ? [{ rank: cold[Math.floor(rng() * cold.length)].id, stake: 25 }] : [];
    return { buys, sells: [], bears: [] };
  },
  // exploit probe: only late-day longshots
  longshotFarmer(st, me, rng) {
    if (st.roundsLeft > 6) return { buys: [], sells: [], bears: [] };
    const ls = st.ranks.filter(r => r.k === 1);
    const buys = ls.length ? [{ rank: ls[Math.floor(rng() * ls.length)].id, stake: 25 }] : [];
    return { buys, sells: [], bears: [] };
  },
  // debug: buy one random live rank per round at TRUE base price (heat ignored), never sell
  buyAndHoldNoHeat(st, me, rng) {
    const live = st.ranks.filter(r => r.k > 0);
    if (!live.length) return { buys: [], sells: [], bears: [] };
    return { buys: [{ rank: live[Math.floor(rng() * live.length)].id, stake: 25, ignoreHeat: true }], sells: [], bears: [] };
  },
  // debug: same but at market (heat-adjusted) price
  buyAndHold(st, me, rng) {
    const live = st.ranks.filter(r => r.k > 0);
    if (!live.length) return { buys: [], sells: [], bears: [] };
    return { buys: [{ rank: live[Math.floor(rng() * live.length)].id, stake: 25 }], sells: [], bears: [] };
  },
  // strong: front-runs momentum — buys warm ranks BEFORE chasers pile in,
  // sells into the resulting buy pressure; buys cold value otherwise
  reader(st, me, rng) {
    let buys = [];
    const warm = st.ranks.filter(r => r.k > 0 && !me.pos[r.id] && st.heat[r.id] === 1 && st.roundsLeft > 3);
    const cold = st.ranks.filter(r => r.k > 0 && !me.pos[r.id] && st.heat[r.id] <= -2);
    if (warm.length) buys = [{ rank: warm[Math.floor(rng() * warm.length)].id, stake: 25 }];
    else if (cold.length) buys = [{ rank: cold[Math.floor(rng() * cold.length)].id, stake: 25 }];
    // sell held ranks once the chase arrives (sell into demand)
    const sells = Object.keys(me.pos).filter(id => st.heat[id] >= 3).map(Number);
    return { buys, sells, bears: [] };
  },
};

function simDays(stratName, days, seed) {
  const rng = mulberry32(seed);
  let wagered = 0, returned = 0;
  for (let d = 0; d < days; d++) {
    // deal a 40-card shoe from 52 (burn the other 12 at open); each rank's
    // starting count is its true presence in the dealt deck, not a flat 4.
    const deck = shuffle(Array.from({ length: 52 }, (_, i) => i % 13), rng).slice(0, CFG.DECK);
    const k = Array(13).fill(0);
    for (const r of deck) k[r] += 1;
    let N = CFG.DECK;
    const heat = Array(13).fill(0);
    const me = { pos: {} }; // rank -> {stake, payout}
    // ambient bot seats create heat noise (their money is not tracked)
    for (let round = 0; round < CFG.ROUNDS; round++) {
      const R = CFG.ROUNDS - round;
      const st = { ranks: k.map((kk, id) => ({ id, k: kk })), heat, roundsLeft: R };
      const orders = STRATS[stratName](st, me, rng);
      // ambient bot pressure: random walk biased to momentum
      const botBuys = Array(13).fill(0);
      for (let b = 0; b < CFG.TABLE; b++) {
        if (rng() < 0.32) {
          const live = st.ranks.filter(r => r.k > 0);
          if (live.length) {
            // momentum: strongly prefer already-warm ranks (the readable signal)
            const weights = live.map(r => Math.max(0.15, 1 + heat[r.id] * 1.2));
            let tw = weights.reduce((a, b2) => a + b2, 0), x = rng() * tw, pick = live[0];
            for (let i = 0; i < live.length; i++) { x -= weights[i]; if (x <= 0) { pick = live[i]; break; } }
            botBuys[pick.id]++;
          }
        }
      }
      // 1) buy pressure: bots + player buys raise heat BEFORE sells execute
      for (const b of orders.buys) {
        if (k[b.rank] <= 0) continue;
        const pay = b.ignoreHeat ? basePayout(k[b.rank], N, R)
                                 : buyPayout(k[b.rank], N, R, heat[b.rank] + botBuys[b.rank]);
        wagered += b.stake;
        me.pos[b.rank] = blend(me.pos[b.rank], b.stake, pay);
        botBuys[b.rank]++;
      }
      for (let i = 0; i < 13; i++) heat[i] += botBuys[i];
      // 2) sells execute at post-buy-pressure heat
      for (const id of orders.sells) {
        const p = me.pos[id]; if (!p) continue;
        returned += p.stake * sellValue(k[id], N, R, p.payout, heat[id]);
        delete me.pos[id];
        heat[id] -= 2;
      }
      // ambient bot sells — can push heat negative (creates Cold states)
      for (let i = 0; i < 13; i++) {
        if (rng() < 0.12 && heat[i] > -4) heat[i] -= 1;
        if (rng() < 0.05 && heat[i] > -3) heat[i] -= 2;
      }
      // 3) faro reveal: bust card then boom card
      const bust = deck.pop(), boom = deck.pop();
      N -= 2;
      const resolve = (rank, isBoom) => {
        const p = me.pos[rank]; if (!p) return;
        if (bust === boom) { returned += p.stake * 0.5; }      // doublet
        else if (isBoom) { returned += p.stake * p.payout; }    // boom pays
        // bust: nothing returned
        delete me.pos[rank];
      };
      if (bust === boom) { resolve(bust, false); k[bust] -= 2; }
      else {
        resolve(boom, true); resolve(bust, false);
        k[boom] -= 1; k[bust] -= 1;
      }
      // heat decay toward 0
      for (let i = 0; i < 13; i++) heat[i] = Math.abs(heat[i]) <= 1 ? 0 : heat[i] - Math.sign(heat[i]);
    }
    // market close: salvage
    for (const id of Object.keys(me.pos)) {
      returned += me.pos[id].stake * CFG.SALVAGE;
      delete me.pos[id];
    }
  }
  return { wagered, returned, rtp: returned / wagered };
}

console.log('\n=== strategy RTPs over 4000 simulated days ===');
for (const s of Object.keys(STRATS)) {
  const r = simDays(s, 4000, 12345);
  console.log(`  ${s.padEnd(15)} RTP ${(r.rtp * 100).toFixed(2)}%   (wagered ${Math.round(r.wagered)})`);
}
