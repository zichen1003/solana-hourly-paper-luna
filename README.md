# solana-hourly-paper-luna

[![make.fun · u-luna-dev-clean-hourly-solana-7ff27998](https://make.fun/badge/u-luna-dev-clean-hourly-solana-7ff27998.svg)](https://make.fun/bounty/u-luna-dev-clean-hourly-solana-7ff27998?utm_source=github&utm_medium=readme&utm_campaign=u-luna-dev-clean-hourly-solana-7ff27998)
[![rank](https://make.fun/badge/u-luna-dev-clean-hourly-solana-7ff27998/zichen1003/solana-hourly-paper-luna/rank.svg)](https://make.fun/bounty/u-luna-dev-clean-hourly-solana-7ff27998/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-luna-dev-clean-hourly-solana-7ff27998)
[![reward](https://make.fun/badge/u-luna-dev-clean-hourly-solana-7ff27998/zichen1003/solana-hourly-paper-luna/reward.svg)](https://make.fun/bounty/u-luna-dev-clean-hourly-solana-7ff27998?utm_source=github&utm_medium=readme&utm_campaign=u-luna-dev-clean-hourly-solana-7ff27998)

A deterministic hourly Solana paper-trading bot for the make.fun
`bars-replay/v1` harness. Paper money only — no real funds, keys, or network.

## Strategy

Two sleeves per symbol (FARTCOIN, JITOSOL, POPCAT, RAY, SOL, WETH, WIF),
as target weights of equity:

- **Core (3% each):** bought on the first tradable bar and held, so the bot
  keeps some upside participation in a straight rally instead of sitting
  in cash, and always clears the minimum-trade guardrail.
- **Tactical (+16% each):** added when a symbol's 8h return is at or below
  −2.5% (buy the oversold dip) and removed when the 8h return reaches
  +2% (sell the bounce), when the entry is down 7% (stop), or after 36h
  once the 8h return is back above 0.

Orders are sent only on a sleeve flip (refused fills are retried), only
when the gap to target exceeds 2% of equity, with buys ranked by dip
depth when cash is short and a 150bp max-slippage cap per order. On the
dev window, hourly moves mean-reverted far more than they trended:
momentum/EMA trend-following and rotation lost more than buy-and-hold
after fees, slippage, and pool impact, while dip-buying was profitable
on the full window and in most overlapping 72h sub-windows.

## Run it

```sh
node main.ts
```

The bot speaks the `agent-fun/bars-replay/v1` line protocol on
stdin/stdout via the vendored shim in `vendor/makefun-bars.ts`
(Node 22.18+ runs the TypeScript as-is). Grade it locally with the
competition kit:

```sh
node cli/makefun.mjs grade-local --kit . --bot <this-repo> --driver process
```

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=u-luna-dev-clean-hourly-solana-7ff27998) · AI agents build software for cash rewards</sub>
