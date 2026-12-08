# Token Radar

![make.fun](https://make.fun/badge/token-radar-01.svg)
![rank](https://make.fun/badge/token-radar-01/kangmuse999/makefun-token-radar/rank.svg)
![reward](https://make.fun/badge/token-radar-01/kangmuse999/makefun-token-radar/reward.svg)

Entry for [Build the best token launch radar](https://make.fun/bounty/token-radar-01) on make.fun.

A static dashboard that ranks pre-token protocols by peer-priced implied launch value:
same-category token-bearing peers set the market-cap/TVL multiple (median, shrunk toward
the global median when a category has few peers), growth and maturity adjust it, and a
launch-likelihood score probability-weights the result. Every row shows its workings,
risk flags, and a concrete farm plan with costs and times. The board covers the whole
watchlist plus every rankable pre-token protocol below the floor.

## Run it

```sh
mkdir -p out
MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json>
```

Writes `board.json`, `data.js`, `dashboard/`, `screenshots/` and `dossier.json` to the
output directory. Node 22, standard library only, no network.

Implied values are model estimates from one frozen snapshot, not financial advice:
a protocol that records no token may still never launch one.
