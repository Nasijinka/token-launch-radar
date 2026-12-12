# Token Launch Radar

[![make.fun competition](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/Nasijinka/token-launch-radar/rank.svg)](https://make.fun/bounty/token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/Nasijinka/token-launch-radar/reward.svg)](https://make.fun/bounty/token-radar-01)

An offline dashboard that ranks protocols recording no token yet by the
implied value of the token they may one day launch, with a concrete farm
plan for each. Built for the make.fun competition
[Build the best token launch radar](https://make.fun/bounty/token-radar-01).

## Model

The sealed snapshot carries TVL, 7-day TVL change, category, chains, listed
date, and the market caps of protocols whose token already trades — no fees
or revenue — so the model uses exactly those:

```
implied value = compressed TVL x category multiple x launch probability
                x momentum x chain breadth x data quality
```

- **Category multiple:** median market-cap/TVL of tokened protocols in the
  same category, shrunk toward the global median by sample size and clipped
  to [0.02x, 1.2x], so a category with two wild comparables cannot dominate.
- **Compressed TVL:** above the $50M watchlist floor, TVL scales with a 0.85
  exponent. Size saturates: a $2.7B curator is not 27x a $100M perp venue.
- **Launch probability:** a category prior for how natural a token is for
  that kind of protocol (user-facing venues high; service businesses and
  infrastructure low), aged by how long it has run with no token recorded.
- **Momentum / breadth:** 7-day TVL change through a tanh, plus a capped
  bonus for operating on many chains.

The board ranks every eligible pre-token protocol in the snapshot (all 40
watchlist protocols covered), sets the already-tokened protocols aside as
the comparables, and excludes wrapped, bridged and CEX products. Each row
shows its components, a value band, risk flags, and 5 farm steps with
capital, duration and exit rules. Nothing is hardcoded by protocol name.

## Run

Node 22.18+, standard library only, no network:

```sh
mkdir -p out
MAKEFUN_OUTPUT_DIR=out node main.ts --input /path/to/snapshot.json
# then open out/dashboard/index.html
```

Writes `board.json`, `data.js`, `dashboard/`, `screenshots/` and
`dossier.json` (via the vendored `vendor/makefun-board.ts`) into the output
directory. Output is a pure function of the snapshot: two runs are identical.

## Layout

- `main.ts` — entry program (read snapshot, write board/data/dossier)
- `lib/model.ts` — the valuation model, eligibility filter and farm plans
- `dashboard/` — static page (board, detail view, filters, sorting)
- `vendor/makefun-board.ts` — make.fun dossier library, byte-copied from kit
- `screenshots/` — board, detail and filtered views

Implied values are ranking estimates, not price predictions. Most pre-token
protocols never airdrop; farming can lose money.
