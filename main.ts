// Clean Hourly Solana Paper Bot — two-sleeve mean-reversion strategy.
//
// Paper money only: this bot speaks agent-fun/bars-replay/v1 on stdin/stdout
// (see vendor/makefun-bars.ts) and never touches real funds, keys, or network.
//
// Why this shape (dev window: 136 hourly bars, 7 symbols, all down 3-15%,
// buy-and-hold about -8.6% on 10,000 USDC):
//   * Hourly crypto moves in the dev window mean-revert far more than they
//     trend: per-symbol momentum/EMA trend-following and cross-sectional
//     rotation all lost more than buy-and-hold after the 10bp fee + 5bp
//     slippage + pool-impact costs, mostly through churn.
//   * Buying sharp 8h dips and selling the bounce was the one family that
//     made money on the full dev window, on both halves, and in most
//     overlapping 72h sub-windows (the final window's length).
//   * A pure dip bot sits in cash through a straight rally and cannot beat
//     buy-and-hold there, so a small always-on core sleeve keeps some
//     upside participation and guarantees the minimum-trade guardrail.
//
// Sleeves (target weights of equity, per symbol):
//   * Core: 3% in every symbol, bought on the first tradable bar, held.
//   * Tactical: +16% when the symbol's 8h return is <= -2.5% (oversold
//     dip); removed when the 8h return reaches >= +2% (bounce sold),
//     when the tactical entry is down 7% (stop), or after 36h if the 8h
//     return is back above 0 (stale position recycled).
// Orders are only sent on a sleeve flip (or to retry a refused fill), and
// only when the gap to target exceeds 2% of equity, so the bot does not
// rebalance drift or average down. Buys are ranked by dip depth when cash
// cannot fund every flip at once. Deterministic: no clock, no randomness.

import { runBars, type BuyInput, type OrderInput, type SellInput } from './vendor/makefun-bars.ts';

const CORE_BPS = 300; // 3% of equity per symbol, always held
const TACT_BPS = 1600; // +16% of equity per symbol while the dip trade is on
const DIP_BARS = 8; // lookback for the oversold / bounce signal
const DIP_ENTER = -0.025; // 8h return at or below this: buy the dip
const DIP_EXIT = 0.02; // 8h return at or above this: sell the bounce
const STOP = -0.07; // tactical entry down this much: cut it
const MAX_HOLD = 36; // bars before a stale tactical position is recycled
const BAND_BPS = 200; // ignore target gaps under 2% of equity
const MAX_SLIPPAGE_BPS = 150; // refuse fills >1.5% away from the decision close

const closes = new Map<string, number[]>();
const tacticalOn = new Map<string, boolean>();
const entryClose = new Map<string, number>();
const entrySeq = new Map<string, number>();
// Symbols whose target changed and whose fill has not landed yet; these are
// retried each bar (a refused fill is resent), everything else is left alone.
const pending = new Set<string>();
let coreStarted = false;

await runBars({
  onBatch(state, batch) {
    for (const bar of batch.bars) {
      const xs = closes.get(bar.symbol) ?? [];
      xs.push(Number(bar.c));
      closes.set(bar.symbol, xs);
    }
    if (state.warmingUp) return [];

    const symbols = state.hello.symbols.map((s) => s.symbol);
    if (!coreStarted) {
      coreStarted = true;
      for (const s of symbols) pending.add(s);
    }

    // Flip tactical sleeves on this bar's closes.
    const dipDepth = new Map<string, number>();
    for (const s of symbols) {
      const xs = closes.get(s);
      if (xs === undefined || xs.length <= DIP_BARS) continue;
      const last = xs[xs.length - 1]!;
      const ret = last / xs[xs.length - 1 - DIP_BARS]! - 1;
      dipDepth.set(s, -ret);
      if (tacticalOn.get(s)) {
        const pnl = last / (entryClose.get(s) ?? last) - 1;
        const age = state.seq - (entrySeq.get(s) ?? state.seq);
        if (ret >= DIP_EXIT || pnl <= STOP || (age >= MAX_HOLD && ret > 0)) {
          tacticalOn.set(s, false);
          pending.add(s);
        }
      } else if (ret <= DIP_ENTER) {
        tacticalOn.set(s, true);
        entryClose.set(s, last);
        entrySeq.set(s, state.seq);
        pending.add(s);
      }
    }

    const equity = state.equity;
    const band = (equity * BigInt(BAND_BPS)) / 10000n;
    const minNotional = BigInt(state.hello.fees.min_notional_quote_units);
    const sells: SellInput[] = [];
    const buys: { order: BuyInput; depth: number }[] = [];
    let cash = state.cash;

    // Sells first (their proceeds fund later bars, never this reply), then
    // buys ranked by dip depth so the most oversold symbols get cash first.
    const ordered = [...pending].sort((a, b) => (dipDepth.get(b) ?? 0) - (dipDepth.get(a) ?? 0));
    for (const s of ordered) {
      const targetBps = CORE_BPS + (tacticalOn.get(s) ? TACT_BPS : 0);
      const target = (equity * BigInt(targetBps)) / 10000n;
      const held = state.positions.get(s);
      const value = held === undefined ? 0n : state.value(s, held.qty);
      const gap = target - value;
      if (gap <= band && gap >= -band) {
        pending.delete(s);
        continue;
      }
      if (gap < 0n && held !== undefined && held.qty > 0n) {
        // Sell the excess fraction of the position, keeping the core.
        const sellQty = (held.qty * -gap) / value;
        if (sellQty > 0n) {
          sells.push({ side: 'sell', symbol: s, qty: sellQty, max_slippage_bps: MAX_SLIPPAGE_BPS });
        } else {
          pending.delete(s);
        }
      }
    }
    for (const s of ordered) {
      if (!pending.has(s)) continue;
      const targetBps = CORE_BPS + (tacticalOn.get(s) ? TACT_BPS : 0);
      const target = (equity * BigInt(targetBps)) / 10000n;
      const held = state.positions.get(s);
      const value = held === undefined ? 0n : state.value(s, held.qty);
      const gap = target - value;
      if (gap <= band) continue;
      const room = state.weightRoom(s);
      let spend = gap < room ? gap : room;
      if (spend > cash) spend = cash;
      if (spend < minNotional || spend <= band / 2n) continue; // retry next bar
      buys.push({
        order: { side: 'buy', symbol: s, notional_quote_units: spend, max_slippage_bps: MAX_SLIPPAGE_BPS },
        depth: dipDepth.get(s) ?? 0,
      });
      cash -= spend;
    }

    const orders: OrderInput[] = [...sells, ...buys.map((b) => b.order)];
    return orders.slice(0, state.hello.caps.max_orders_per_bar);
  },
});
