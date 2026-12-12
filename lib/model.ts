// Token launch radar model v1 — original model written for token-radar-01.
//
// Question answered: "which protocol that records no token yet is worth farming
// next, what might that token be worth if it launches, and what do I do?"
//
// The snapshot carries no fees or revenue, so the model is built only from
// what it does carry: TVL, 7-day TVL change, category, chains, listed date,
// and the market caps of protocols whose token already trades.
//
// Implied value = compressed TVL x category multiple x launch probability
//                 x momentum x breadth x data-quality
//
// - Category multiple: median (market cap / TVL) of tokened protocols in the
//   same category, shrunk toward the global median by sample size and clipped,
//   so a category with two wild comparables cannot dominate the board.
// - Compressed TVL: TVL above the $50M watchlist floor is scaled with a 0.8
//   exponent. A $2.7B curator is not 27x as likely to drop a valuable token
//   as a $100M perp DEX; size saturates, and the board should say so.
// - Launch probability: a category prior for "a token is a natural next step
//   for this kind of protocol", aged by how long it has already run with no
//   token recorded. Service businesses (curators, allocators, RWA managers)
//   score lower than user-facing venues (perps, prediction markets, DEXs).
// - Momentum: 7-day TVL change through a tanh, so one hot week helps a
//   little and one capitulation week hurts a little; neither decides.
// - Breadth: a small bonus for operating on many chains (more surface for a
//   points programme to reward), capped.
// - Data quality: missing listed date / missing 7-day change is a small
//   discount, and is shown as a flag rather than hidden.
//
// Every component is exported per row so the dashboard detail view can show
// the arithmetic. Nothing is hardcoded by protocol name.

export interface Protocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export interface Snapshot {
  as_of: string;
  floor_usd: number;
  protocols: Protocol[];
  watchlist: string[];
}

export interface Row {
  slug: string;
  name: string;
  rank: number;
  implied_value_usd: number;
  farm_steps: string[];
  category: string;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  watchlist: boolean;
  multiple: number;
  comparables: number;
  launch_probability: number;
  momentum_factor: number;
  breadth_factor: number;
  age_days: number | null;
  band_low_usd: number;
  band_high_usd: number;
  flags: string[];
  why: string;
}

const EXCLUDED_CATEGORIES = new Set([
  'CEX', 'Bridge', 'Canonical Bridge', 'Cross Chain Bridge',
  'Liquid Staking', 'Liquid Restaking', 'Restaked BTC',
]);
const EXCHANGE_PREFIX = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/;
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;
const VERSION_SUFFIX = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

// How natural a token launch is for each kind of protocol. User-facing
// venues that already run points/fee switches sit at the top; businesses
// that sell a service to other protocols, or infrastructure that already
// has a native asset elsewhere, sit at the bottom.
const LAUNCH_PRIOR: Record<string, number> = {
  'Prediction Market': 0.85, 'Derivatives': 0.82, 'Dexs': 0.78,
  'Lending': 0.72, 'Basis Trading': 0.68, 'Yield': 0.66,
  'Yield Aggregator': 0.62, 'Liquidity Manager': 0.6, 'Launchpad': 0.6,
  'Leveraged Farming': 0.58, 'Farm': 0.58, 'Restaking': 0.58,
  'Collateral Markets': 0.55, 'Options Vault': 0.55, 'Privacy': 0.55,
  'Insurance': 0.5, 'OTC Marketplace': 0.5, 'Indexes': 0.48,
  'Onchain Capital Allocator': 0.42, 'Risk Curators': 0.38,
  'Uncollateralized Lending': 0.44, 'Interest Rate Derivatives': 0.44,
  'RWA': 0.4, 'CeDeFi': 0.4, 'CDP': 0.36, 'CDP Manager': 0.36,
  'Stablecoin Wrapper': 0.32, 'Dual-Token Stablecoin': 0.32,
  'Anchor BTC': 0.3, 'Decentralized BTC': 0.3, 'Staking Pool': 0.3,
  'Token Locker': 0.3, 'Governance Incentives': 0.3,
  'Crypto Card Issuer': 0.28, 'Chain': 0.24, 'Payments': 0.22,
};
const DEFAULT_PRIOR = 0.45;

export function parseSnapshot(text: string): Snapshot {
  const raw = JSON.parse(text) as Snapshot;
  if (!Array.isArray(raw.protocols) || !Array.isArray(raw.watchlist)) {
    throw new Error('snapshot: protocols/watchlist arrays missing');
  }
  return raw;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

function clamp(x: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, x));
}

function ageDays(listedAt: string | null, asOf: string): number | null {
  if (!listedAt) return null;
  const ms = Date.parse(`${asOf}T00:00:00Z`) - Date.parse(`${listedAt}T00:00:00Z`);
  return Number.isFinite(ms) ? Math.max(0, Math.round(ms / 86_400_000)) : null;
}

/** Category mcap/TVL multiples from tokened comparables, shrunk to global. */
export function categoryMultiples(protocols: Protocol[]): Map<string, { multiple: number; n: number }> {
  const byCategory = new Map<string, number[]>();
  const all: number[] = [];
  for (const p of protocols) {
    if ((p.gecko_id || p.symbol) && p.mcap_usd && p.mcap_usd > 0 && p.tvl_usd > 0) {
      // Winsorise at 2x: a token worth more than twice its TVL is a story
      // stock, and one such comparable must not set a whole category's price.
      const ratio = Math.min(2, p.mcap_usd / p.tvl_usd);
      all.push(ratio);
      const key = p.category ?? 'Uncategorised';
      byCategory.set(key, [...(byCategory.get(key) ?? []), ratio]);
    }
  }
  const globalMedian = median(all);
  const out = new Map<string, { multiple: number; n: number }>();
  for (const [category, ratios] of byCategory) {
    const weight = ratios.length / (ratios.length + 8);
    const shrunk = weight * median(ratios) + (1 - weight) * globalMedian;
    out.set(category, { multiple: clamp(shrunk, 0.02, 0.9), n: ratios.length });
  }
  out.set('__global__', { multiple: clamp(globalMedian, 0.02, 1.2), n: all.length });
  return out;
}

function isPreToken(p: Protocol): boolean {
  return !p.gecko_id && !p.symbol;
}

/** Board universe: records no token, and is not a wrapped/bridged/CEX product. */
export function eligible(p: Protocol): boolean {
  if (!isPreToken(p)) return false;
  if (p.category && EXCLUDED_CATEGORIES.has(p.category)) return false;
  if (WRAPPED_WORD.test(p.name) || EXCHANGE_PREFIX.test(p.name)) return false;
  return true;
}

function launchProbability(p: Protocol, age: number | null): number {
  let prob = LAUNCH_PRIOR[p.category ?? ''] ?? DEFAULT_PRIOR;
  if (age === null) prob *= 0.92;
  else if (age < 180) prob *= 1.08; // young and already large: launch still ahead
  else if (age > 1095) prob *= 0.72; // three years, no token: probably never
  else if (age > 730) prob *= 0.85;
  if (VERSION_SUFFIX.test(p.name)) prob *= 0.8; // a V2 usually inherits a V1 token
  return clamp(prob, 0.05, 0.92);
}

function farmSteps(p: Protocol, prob: number): string[] {
  const chain = p.chains[0] ?? 'its main chain';
  const size = p.tvl_usd >= 500_000_000 ? '$500-$2,000' : p.tvl_usd >= 100_000_000 ? '$200-$1,000' : '$50-$500';
  const cat = p.category ?? 'protocol';
  const action: Record<string, string> = {
    'Dexs': `Trade on ${p.name} weekly: 3-5 swaps of $25-$100 on ${chain} plus one LP position held 2-4 weeks; budget ${size} of working capital and $5-$20 in gas.`,
    'Derivatives': `Open small, real positions on ${p.name} (${chain}): $50-$200 margin, close and reopen weekly for 4-8 weeks; fees and funding are the cost, keep leverage under 3x.`,
    'Prediction Market': `Trade ${p.name} markets with $10-$50 tickets across at least 5 different events over 4 weeks; volume and distinct markets usually count more than one big bet.`,
    'Lending': `Supply ${size} to ${p.name} on ${chain} and borrow a small amount against it for 2-6 weeks, repaying once; both sides of the book are what points programmes measure.`,
    'Risk Curators': `Deposit ${size} into a ${p.name}-curated vault for 4-8 weeks and leave it; curator rewards, if any, follow time-weighted deposits, so churn earns nothing.`,
    'Onchain Capital Allocator': `Deposit ${size} into a ${p.name} vault on ${chain} for 4-8 weeks; check weekly that the vault strategy has not rotated into something you would not hold.`,
    'RWA': `Complete KYC if ${p.name} requires it, then hold ${size} of its product for 4-12 weeks; RWA launches are slow and regulated, so size small and expect a long wait.`,
    'Yield': `Deposit ${size} into ${p.name} on ${chain} for 3-6 weeks and compound once; record the deposit transaction hash in case a claim page asks for proof.`,
    'Basis Trading': `Deposit ${size} into ${p.name} for 3-6 weeks; basis strategies can lose money when funding flips, so treat the yield as payment for that risk, not a bonus.`,
  };
  const main = action[cat] ??
    `Use ${p.name} (${cat}) on ${chain} with ${size} for 3-6 weeks, doing the protocol's core action at least once a week; steady real usage is what pre-token programmes reward.`;
  return [
    `Start on ${chain} with a fresh wallet you control; fund it with ${size} plus $10-$30 of gas money, and never sign a transaction you cannot explain.`,
    main,
    `Join ${p.name}'s Discord/X and finish any official quest or points page it links; budget 30-60 minutes once, then 10 minutes a week to stay active.`,
    `Calendar a weekly 5-minute check: TVL trend, any points announcement, and whether a token has been confirmed; exit if TVL falls more than 30% in a week.`,
    prob >= 0.6
      ? `Model launch chance is ${Math.round(prob * 100)}%: keep the position until a token is confirmed or 3 months pass, then reassess rather than farming forever.`
      : `Model launch chance is only ${Math.round(prob * 100)}%: farm this with spare capital only, and stop after 6-8 weeks if no points programme appears.`,
  ];
}

export function buildRadar(snapshot: Snapshot) {
  const multiples = categoryMultiples(snapshot.protocols);
  const globalMultiple = multiples.get('__global__')!;
  const watchlist = new Set(snapshot.watchlist);
  const floor = snapshot.floor_usd || 50_000_000;

  const scored = snapshot.protocols.filter(eligible).map((p) => {
    const category = p.category ?? 'Uncategorised';
    const comp = multiples.get(category) ?? globalMultiple;
    const age = ageDays(p.listed_at, snapshot.as_of);
    const prob = launchProbability(p, age);
    const momentum = p.change_7d === null ? 0.98 : 1 + 0.18 * Math.tanh(p.change_7d / 15);
    const breadth = 1 + 0.05 * Math.min(4, Math.log2(Math.max(1, p.chains.length)));
    const quality = (p.listed_at ? 1 : 0.97) * (p.change_7d === null ? 0.98 : 1);
    const compressedTvl = floor * Math.pow(p.tvl_usd / floor, 0.8);
    const value = compressedTvl * comp.multiple * prob * momentum * breadth * quality;

    const flags: string[] = [];
    if (watchlist.has(p.slug)) flags.push('watchlist');
    if (VERSION_SUFFIX.test(p.name)) flags.push('versioned name');
    if (p.chains.length === 1) flags.push('single chain');
    if (p.change_7d !== null && p.change_7d < -10) flags.push('sharp 7d outflow');
    if (p.change_7d !== null && p.change_7d > 10) flags.push('hot 7d inflow');
    if (age !== null && age < 90) flags.push('very young');
    if (age !== null && age > 1095) flags.push('3y+ no token');
    if (!p.listed_at) flags.push('no listed date');
    if (comp.n < 3) flags.push('thin comparables');

    const why =
      `$${Math.round(p.tvl_usd / 1e6)}M TVL in ${category}, valued at the category's ` +
      `${comp.multiple.toFixed(2)}x mcap/TVL from ${comp.n} tokened comparables, ` +
      `discounted to a ${Math.round(prob * 100)}% launch chance` +
      (p.change_7d === null ? '.' : ` with TVL ${p.change_7d >= 0 ? 'up' : 'down'} ${Math.abs(p.change_7d).toFixed(1)}% in 7 days.`);

    return { p, category, comp, age, prob, momentum, breadth, value, flags, why };
  });

  scored.sort((a, b) => b.value - a.value || b.p.tvl_usd - a.p.tvl_usd || a.p.slug.localeCompare(b.p.slug));

  const rows: Row[] = scored.map((s, i) => {
    const implied = Math.max(1, Math.round(s.value));
    return {
      slug: s.p.slug, name: s.p.name, rank: i + 1, implied_value_usd: implied,
      farm_steps: farmSteps(s.p, s.prob),
      category: s.category, chains: s.p.chains, tvl_usd: s.p.tvl_usd,
      change_7d: s.p.change_7d, listed_at: s.p.listed_at,
      watchlist: watchlist.has(s.p.slug),
      multiple: Number(s.comp.multiple.toFixed(4)), comparables: s.comp.n,
      launch_probability: Number(s.prob.toFixed(3)),
      momentum_factor: Number(s.momentum.toFixed(3)),
      breadth_factor: Number(s.breadth.toFixed(3)),
      age_days: s.age,
      band_low_usd: Math.max(1, Math.round(implied * 0.45)),
      band_high_usd: Math.round(implied * 2.2),
      flags: s.flags, why: s.why,
    };
  });

  const live = snapshot.protocols.filter((p) => !isPreToken(p));
  const excluded = snapshot.protocols.filter((p) => isPreToken(p) && !eligible(p));
  const radar = {
    as_of: snapshot.as_of,
    floor_usd: floor,
    universe: snapshot.protocols.length,
    watchlist_size: snapshot.watchlist.length,
    board_size: rows.length,
    live_size: live.length,
    excluded_size: excluded.length,
    global_multiple: Number(globalMultiple.multiple.toFixed(4)),
    global_comparables: globalMultiple.n,
    rows,
    live_examples: live
      .filter((p) => p.mcap_usd)
      .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0))
      .slice(0, 12)
      .map((p) => ({ name: p.name, symbol: p.symbol, category: p.category, tvl_usd: p.tvl_usd, mcap_usd: p.mcap_usd })),
  };
  return { board: rows, radar };
}

export function boardIssue(rows: Row[], snapshot: Snapshot): string | null {
  if (rows.length < 100 || rows.length > 4000) return `rows ${rows.length} outside 100-4000`;
  const slugs = new Set(snapshot.protocols.map((p) => p.slug));
  const seen = new Set<string>();
  let previous = Infinity;
  for (const [i, row] of rows.entries()) {
    if (row.rank !== i + 1) return `rank gap at ${row.slug}`;
    if (!slugs.has(row.slug) || seen.has(row.slug)) return `bad slug ${row.slug}`;
    seen.add(row.slug);
    if (!Number.isInteger(row.implied_value_usd) || row.implied_value_usd < 1) return `bad value ${row.slug}`;
    if (row.implied_value_usd > previous) return `value rises at rank ${row.rank}`;
    previous = row.implied_value_usd;
    if (row.farm_steps.length < 3 || row.farm_steps.length > 12) return `farm steps ${row.slug}`;
    for (const step of row.farm_steps) {
      const len = step.trim().length;
      if (len < 20 || len > 600) return `farm step length ${len} at ${row.slug}`;
    }
  }
  for (const slug of snapshot.watchlist) if (!seen.has(slug)) return `watchlist missing ${slug}`;
  return null;
}

export function dataScript(radar: unknown): string {
  return `window.RADAR = ${JSON.stringify(radar)};\n`;
}
