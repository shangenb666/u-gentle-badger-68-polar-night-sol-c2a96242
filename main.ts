// Polar Night SOL hourly bot (agent-fun/bars-replay/v1): 72 scored
// hours, seven symbols, long only, 25% max weight per symbol, at
// least 8 trades, max drawdown at most 25%, and it must beat the
// house equal-weight buy-and-hold to be paid.
//
// Concentrated trend following, the opposite temperament to a broad
// basket: every 6 bars the universe is ranked by a volatility-scaled
// trend score - (0.65 x 18h + 0.35 x 6h return) divided by the 24h
// hourly volatility - and only names above their 24h mean with a
// positive score qualify. The bot holds at most the top 2, each at
// the 25% cap, so it is never more than half invested; the other
// half is a permanent cash buffer that caps drawdown and lets a
// falling tape hurt buy-and-hold more than this bot. A position 10%
// below cost is cut at the next decision bar, and a name that drops
// out of the top 2 is sold in full. Sells and buys never share a
// reply, and buys shrink while pool impact would exceed 40 bps.
//
// Six-bar decisions over 72 hours give twelve chances to rotate,
// clearing the 8-trade minimum through rotation alone. With no
// warm-up the first decision is at bar 6 on the 6h return. Fixed
// parameters, no clock, no randomness: both executions agree.

import { runBars, type BuyInput, type OrderInput } from './vendor/makefun-bars.ts';

const TOP_N = 2; // 2 x 25% cap = half invested, half permanent cash
const EVERY = 6;
const STOP = 0.1;
const MAX_IMPACT_BPS = 40n;
const SLIP_BPS = 250;

const series = new Map<string, (number | null)[]>();
let nextDecision = 0;
let queuedBuys: { symbol: string; weight: number }[] | null = null;

function ret(symbol: string, seq: number, lookback: number): number | null {
  const closes = series.get(symbol);
  if (closes === undefined) return null;
  const now = closes[seq];
  const then = closes[seq - lookback];
  if (now == null || then == null || then <= 0) return null;
  return now / then - 1;
}

function meanAndVol(symbol: string, seq: number): { mean: number; vol: number } | null {
  const closes = series.get(symbol);
  if (closes === undefined || seq < 23) return null;
  let sum = 0;
  let n = 0;
  for (let i = seq - 23; i <= seq; i++) {
    const c = closes[i];
    if (c != null) {
      sum += c;
      n++;
    }
  }
  if (n < 18) return null;
  let sq = 0;
  let m = 0;
  for (let i = seq - 23; i < seq; i++) {
    const a = closes[i];
    const b = closes[i + 1];
    if (a != null && b != null && a > 0) {
      const r = b / a - 1;
      sq += r * r;
      m++;
    }
  }
  return { mean: sum / n, vol: m > 0 ? Math.sqrt(sq / m) : 0 };
}

await runBars({
  onHello(state) {
    nextDecision = state.warmupBars > 0 ? state.warmupBars : 6;
  },
  onBatch(state, batch) {
    for (const { symbol } of state.hello.symbols) {
      const closes = series.get(symbol) ?? [];
      const close = state.close(symbol);
      closes.push(close === null ? null : Number(close));
      series.set(symbol, closes);
    }
    if (state.warmingUp) return [];

    const equity = Number(state.equity);
    const placeBuys = (targets: { symbol: string; weight: number }[]): BuyInput[] => {
      const orders: BuyInput[] = [];
      let cash = state.cash;
      for (const target of targets) {
        if (orders.length >= state.hello.caps.max_orders_per_bar) break;
        if (state.close(target.symbol) === null) continue;
        const held = Number(state.value(target.symbol, state.positions.get(target.symbol)?.qty ?? 0n));
        let amount = BigInt(Math.floor(target.weight * equity - held));
        const room = state.weightRoom(target.symbol);
        if (amount > room) amount = room;
        if (amount > cash) amount = cash;
        while (amount > 0n) {
          const impact = state.impactBps(target.symbol, amount);
          if (impact === null || impact <= MAX_IMPACT_BPS) break;
          amount = (amount * 3n) / 4n;
        }
        if (amount < BigInt(state.hello.fees.min_notional_quote_units)) continue;
        orders.push({ side: 'buy', symbol: target.symbol, notional_quote_units: amount, max_slippage_bps: SLIP_BPS });
        cash -= amount;
      }
      return orders;
    };

    if (queuedBuys !== null) {
      const targets = queuedBuys;
      queuedBuys = null;
      return placeBuys(targets);
    }
    if (batch.seq < nextDecision) return [];
    nextDecision = batch.seq + EVERY;

    const scored: { symbol: string; score: number }[] = [];
    for (const { symbol } of state.hello.symbols) {
      const closes = series.get(symbol);
      const now = closes === undefined ? null : closes[batch.seq];
      if (now == null) continue;
      const r18 = ret(symbol, batch.seq, 18);
      const r6 = ret(symbol, batch.seq, 6);
      const mv = meanAndVol(symbol, batch.seq);
      let score: number | null = null;
      if (r18 !== null && r6 !== null && mv !== null) {
        if (now <= mv.mean) continue; // trend filter: above the 24h mean only
        score = (0.65 * r18 + 0.35 * r6) / (0.01 + mv.vol);
      } else if (r6 !== null) {
        score = r6;
      }
      if (score !== null && score > 0) scored.push({ symbol, score });
    }
    scored.sort((a, b) => b.score - a.score);

    const capWeight = state.hello.caps.max_weight_bps / 10000;
    let targets: { symbol: string; weight: number }[];
    if (scored.length === 0 && batch.seq < 18 && state.positions.size === 0) {
      // Cold start with no signal: a half-weight equal basket (the
      // cash buffer stays), replaced by trend picks once they exist.
      const symbols = state.hello.symbols.map((s) => s.symbol).filter((s) => state.close(s) !== null);
      const weight = Math.min(0.5 / Math.max(1, symbols.length), capWeight);
      targets = symbols.map((symbol) => ({ symbol, weight }));
    } else {
      targets = scored.slice(0, TOP_N).map((x) => ({ symbol: x.symbol, weight: capWeight }));
    }
    const want = new Map(targets.map((t) => [t.symbol, t.weight]));

    const sells: OrderInput[] = [];
    for (const [symbol, pos] of state.positions) {
      const value = Number(state.value(symbol, pos.qty));
      const weight = equity > 0 ? value / equity : 0;
      const target = want.get(symbol) ?? 0;
      const stopped = value < Number(pos.cost) * (1 - STOP);
      if (target === 0 || stopped) {
        sells.push({ side: 'sell', symbol, qty: pos.qty, max_slippage_bps: SLIP_BPS });
      } else if (weight > target + 0.05 && value > 0) {
        const excess = BigInt(Math.floor(((weight - target) * equity) / value * Number(pos.qty)));
        if (excess > 0n && excess < pos.qty) {
          sells.push({ side: 'sell', symbol, qty: excess, max_slippage_bps: SLIP_BPS });
        }
      }
    }
    if (sells.length > 0) {
      queuedBuys = targets;
      return sells.slice(0, state.hello.caps.max_orders_per_bar);
    }
    return placeBuys(targets);
  },
});
