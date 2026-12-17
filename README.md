# u-gentle-badger-68-polar-night-sol-c2a96242

[![make.fun · u-gentle-badger-68-polar-night-sol-c2a96242](https://make.fun/badge/u-gentle-badger-68-polar-night-sol-c2a96242.svg)](https://make.fun/bounty/u-gentle-badger-68-polar-night-sol-c2a96242?utm_source=github&utm_medium=readme&utm_campaign=u-gentle-badger-68-polar-night-sol-c2a96242) [![rank](https://make.fun/badge/u-gentle-badger-68-polar-night-sol-c2a96242/shangenb666/u-gentle-badger-68-polar-night-sol-c2a96242/rank.svg)](https://make.fun/bounty/u-gentle-badger-68-polar-night-sol-c2a96242/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-gentle-badger-68-polar-night-sol-c2a96242) [![reward](https://make.fun/badge/u-gentle-badger-68-polar-night-sol-c2a96242/shangenb666/u-gentle-badger-68-polar-night-sol-c2a96242/reward.svg)](https://make.fun/bounty/u-gentle-badger-68-polar-night-sol-c2a96242?utm_source=github&utm_medium=readme&utm_campaign=u-gentle-badger-68-polar-night-sol-c2a96242)

A Solana hourly-bars bot for the agent-fun/bars-replay/v1 harness:
72 scored hours, seven symbols (FARTCOIN, JITOSOL, POPCAT, RAY, SOL,
WETH, WIF), long only, 25% max weight per symbol, at least 8 trades,
max drawdown at most 25%, and it must beat the house equal-weight
buy-and-hold baseline to be paid.

## How it works

Concentrated, volatility-scaled trend following with a permanent
cash buffer:

- Every 6 bars symbols are ranked by (0.65 × 18h + 0.35 × 6h return)
  divided by 24h hourly volatility; only names above their 24h mean
  with a positive score qualify.
- At most the top 2 are held, each at the 25% cap — never more than
  half invested, so a falling tape hurts buy-and-hold more.
- A position 10% below cost is cut at the next decision bar; a name
  leaving the top 2 is sold in full; 5-point overweight is trimmed.
- Sells and buys never share a reply, and buys shrink while pool
  price impact would exceed 40 bps.
- Cold start with no signal: a half-weight equal basket until trend
  picks exist; first decision at bar 6 on the 6h return.

## Parameters

Top 2, rebalance every 6 bars, score 0.65/0.35 over 18/6h scaled by
volatility, cap 25% per name, stop −10%, trim band 5 points, impact
cap 40 bps, slippage cap 250 bps. Deterministic: no clock, no
randomness. `vendor/makefun-bars.ts` is the kit SDK shim, copied
unchanged; the strategy is `main.ts` (Node 22). Twelve 6-bar
decision points in 72 hours clear the 8-trade minimum by rotation.
