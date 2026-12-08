// Token Radar model v2: peer-priced implied value, launch likelihood and risk flags.
//
// Unlike a flat TVL multiple, implied value is priced from the snapshot itself: token-bearing
// protocols in the same category give a market-cap/TVL multiple (median, log-shrunk toward the
// global median when a category has few peers, so one outlier peer cannot price a whole category).
//
//   multiple   = exp((n*ln(category median) + 6*ln(global median)) / (n + 6)), capped 0.03..0.85
//   growthMult = 1 + clamp(change_7d, -60, 120)/100 * 0.35
//   maturity   = 0.65 + min(age_days, 1095)/1095 * 0.35   (unknown age: 300 days)
//   likelihood = 0..100 from age, TVL scale, 7d momentum, chain count and category base rate
//   implied    = TVL * multiple * growthMult * maturity * (0.55 + 0.45 * likelihood/100)
//
// So the board ranks by probability-weighted launch value, and every row shows its workings:
// the peer multiple and peer count behind it, the likelihood score, and plain risk flags.
// No protocol name is special-cased; the same function scores every row.

export interface SnapshotProtocol {
  slug: string; name: string; category: string | null; chains: string[];
  tvl_usd: number; change_7d: number | null; mcap_usd: number | null;
  listed_at: string | null; gecko_id: string | null; symbol: string | null;
}
export interface Snapshot {
  as_of: string; source: string; floor_usd: number;
  protocols: SnapshotProtocol[]; watchlist: string[];
}
export const MODEL_VERSION = 'radar-2 peer-priced';
export const LIVE_ROWS = 24;

export interface FarmStep { text: string; cost: string; time: string; }
export interface BoardRow {
  rank: number; slug: string; name: string; category: string | null; chains: string[];
  tvl_usd: number; change_7d: number | null; mcap_usd: number | null;
  listed_at: string | null; gecko_id: string | null; symbol: string | null;
  token_status: 'pre-token'; age_days: number | null; implied_value_usd: number;
  launch_likelihood: number; risk_flags: string[];
  model: {
    peer_multiple: number; peer_count: number; category_median_multiple: number | null;
    global_median_multiple: number; growth_pct: number; growth_multiplier: number;
    maturity_multiplier: number; likelihood_factor: number; age_days: number | null;
  };
  farm_steps: string[];
}
export interface RadarRow extends Omit<BoardRow, 'gecko_id' | 'symbol' | 'token_status'> { watchlist: boolean; }
export interface LiveRow {
  slug: string; name: string; category: string | null; chains: string[];
  tvl_usd: number; mcap_usd: number | null; change_7d: number | null; multiple: number | null;
}
export interface RadarData {
  as_of: string; source: string; floor_usd: number; model_version: string;
  watchlist_size: number; board_size: number; early_size: number; live_size: number;
  global_median_multiple: number; peer_count: number;
  category_multiples: { category: string; peers: number; median: number; used: number }[];
  rows: RadarRow[]; live: LiveRow[];
}
export class SnapshotError extends Error {
  constructor(message: string) { super(message); this.name = 'SnapshotError'; }
}

const DAY_MS = 86_400_000;
const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;
const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));

export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`), b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;
const EXCHANGE_PREFIX = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/;
const EXCLUDED_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);

export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}
/** Rankable mirrors the watchlist rule: pre-token, not a wrapped/staked/bridged product or a versioned pool. */
export function isRankable(p: SnapshotProtocol): boolean {
  return isPreToken(p) && !EXCLUDED_CATEGORIES.has(p.category ?? '') && !VERSIONED.test(p.name)
    && !WRAPPED_WORD.test(p.name) && !EXCHANGE_PREFIX.test(p.name);
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b), m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

export interface PeerPricing {
  globalMedian: number; peerCount: number;
  byCategory: Map<string, { peers: number; median: number; used: number }>;
}
/** Market-cap/TVL multiples of token-bearing peers (TVL >= $10m, ratio 0.005..10), shrunk to global. */
export function peerPricing(snapshot: Snapshot): PeerPricing {
  const ratios = new Map<string, number[]>(), all: number[] = [];
  for (const p of snapshot.protocols) {
    if (p.mcap_usd === null || p.tvl_usd < 10_000_000 || !p.category || p.category === 'CEX') continue;
    const r = p.mcap_usd / p.tvl_usd;
    if (r < 0.005 || r > 10) continue;
    all.push(r);
    const list = ratios.get(p.category) ?? []; list.push(r); ratios.set(p.category, list);
  }
  const globalMedian = all.length ? median(all) : 0.2;
  const byCategory = new Map<string, { peers: number; median: number; used: number }>();
  for (const [category, list] of ratios) {
    const med = median(list), n = list.length;
    const used = clamp(Math.exp((n * Math.log(med) + 6 * Math.log(globalMedian)) / (n + 6)), 0.03, 0.85);
    byCategory.set(category, { peers: n, median: round4(med), used: round4(used) });
  }
  return { globalMedian: round4(globalMedian), peerCount: all.length, byCategory };
}

/** Category base rate for ever launching a token: governance/points cultures launch, curators rarely do. */
function categoryBase(category: string | null): number {
  const c = (category ?? '').toLowerCase();
  if (c.includes('governance') || c.includes('prediction') || c.includes('dex') || c.includes('perpetual')) return 14;
  if (c.includes('lending') || c.includes('yield') || c.includes('stable') || c.includes('collateral')) return 10;
  if (c.includes('allocator') || c.includes('curator') || c.includes('rwa')) return -6;
  if (c.includes('chain') || c.includes('payments')) return -2;
  return 4;
}

/** 0..100 launch likelihood from age, scale, momentum, reach and category. A score, not a promise. */
export function launchLikelihood(p: SnapshotProtocol, age: number | null): number {
  let score = 38 + categoryBase(p.category);
  const a = age ?? 300;
  score += a < 90 ? -10 : a < 180 ? 2 : a <= 900 ? 14 : a <= 1600 ? 6 : -4; // sweet spot: proven, still pre-token
  score += clamp((Math.log10(Math.max(p.tvl_usd, 1)) - 7) * 9, -6, 18);    // $10m..$1b scale
  score += clamp((p.change_7d ?? 0) * 0.45, -12, 10);                      // momentum, capped both ways
  score += clamp((p.chains.length - 1) * 2.2, 0, 11);                      // multi-chain reach
  if (age === null) score -= 5;
  return Math.round(clamp(score, 3, 96));
}

export function riskFlags(p: SnapshotProtocol, age: number | null, peers: number): string[] {
  const flags: string[] = [];
  if ((p.change_7d ?? 0) <= -10) flags.push(`TVL down ${Math.abs(p.change_7d!).toFixed(1)}% in 7d`);
  if (age !== null && age < 90) flags.push('Listed under 90 days ago');
  if (age === null) flags.push('Listing date unknown');
  if (p.chains.length <= 1) flags.push('Single-chain');
  if (peers < 3) flags.push('Thin peer set for pricing');
  const c = (p.category ?? '').toLowerCase();
  if (c.includes('curator') || c.includes('allocator')) flags.push('Curator model: token optional');
  if (p.tvl_usd >= 1_000_000_000) flags.push('Very large TVL: upside may be priced in');
  return flags.slice(0, 4);
}

export function buildBoard(snapshot: Snapshot, pricing: PeerPricing = peerPricing(snapshot)): BoardRow[] {
  const index = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const chosen = new Map<string, SnapshotProtocol>();
  for (const slug of snapshot.watchlist) { const p = index.get(slug); if (p) chosen.set(slug, p); }
  // Early radar: every rankable pre-token protocol below the watchlist floor, not a top-N slice.
  for (const p of snapshot.protocols) {
    if (!chosen.has(p.slug) && isRankable(p) && p.tvl_usd < snapshot.floor_usd) chosen.set(p.slug, p);
  }
  const scored = [...chosen.values()].map((p) => {
    const age = ageDays(snapshot.as_of, p.listed_at);
    const peer = p.category ? pricing.byCategory.get(p.category) : undefined;
    const multiple = peer?.used ?? pricing.globalMedian;
    const growthPct = clamp(p.change_7d ?? 0, -60, 120);
    const growthMult = 1 + (growthPct / 100) * 0.35;
    const maturityMult = 0.65 + (Math.min(age ?? 300, 1095) / 1095) * 0.35;
    const likelihood = launchLikelihood(p, age);
    const likelihoodFactor = 0.55 + 0.45 * (likelihood / 100);
    const implied = Math.max(1, Math.round(p.tvl_usd * multiple * growthMult * maturityMult * likelihoodFactor));
    return { p, age, peer, multiple, growthPct, growthMult, maturityMult, likelihood, likelihoodFactor, implied };
  });
  scored.sort((a, b) => b.implied - a.implied || (a.p.slug < b.p.slug ? -1 : 1));
  return scored.map((s, i) => ({
    rank: i + 1, slug: s.p.slug, name: s.p.name, category: s.p.category, chains: s.p.chains,
    tvl_usd: s.p.tvl_usd, change_7d: s.p.change_7d, mcap_usd: s.p.mcap_usd,
    listed_at: s.p.listed_at, gecko_id: s.p.gecko_id, symbol: s.p.symbol,
    token_status: 'pre-token', age_days: s.age, implied_value_usd: s.implied,
    launch_likelihood: s.likelihood, risk_flags: riskFlags(s.p, s.age, s.peer?.peers ?? 0),
    model: {
      peer_multiple: round4(s.multiple), peer_count: s.peer?.peers ?? 0,
      category_median_multiple: s.peer?.median ?? null,
      global_median_multiple: pricing.globalMedian,
      growth_pct: s.growthPct, growth_multiplier: round4(s.growthMult),
      maturity_multiplier: round4(s.maturityMult), likelihood_factor: round4(s.likelihoodFactor),
      age_days: s.age,
    },
    farm_steps: farmSteps(s.p, s.age, s.likelihood).map(stepText),
  }));
}

export function stepText(step: FarmStep): string {
  let s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Hold the position and check the protocol's own page.`;
  return s;
}
function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 5_000_000_000) return 250;
  if (p.tvl_usd >= 1_000_000_000) return 150;
  if (p.tvl_usd >= 100_000_000) return 100;
  return 50;
}
function actionFor(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase(), name = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return `Supply $${capital} of USDC to ${name} on ${chain}, then borrow a small amount against it and repay half, so both sides of the market see your wallet.`;
  if (c.includes('dex') || c.includes('basis')) return `Provide $${capital} of liquidity to ${name}'s deepest pool on ${chain} and make one swap a week through the same wallet.`;
  if (c.includes('curator') || c.includes('allocator')) return `Deposit $${capital} into a ${name} vault on ${chain}; curators reward sticky depositors, so avoid churn and keep the vault shares.`;
  if (c.includes('rwa')) return `Mint $${capital} of ${name}'s yield asset on ${chain} and hold it; check eligibility rules first, as some RWA products gate by region.`;
  if (c.includes('yield') || c.includes('farm')) return `Deposit $${capital} into ${name}'s main vault on ${chain} and leave auto-compounding on rather than harvesting weekly.`;
  if (c.includes('stable')) return `Mint or deposit $${capital} of the stable asset through ${name} on ${chain} and use it in one partner protocol.`;
  if (c.includes('restak') || c.includes('staking')) return `Stake $${capital} of the staking asset through ${name} on ${chain} and keep the receipt token unstaked from other farms.`;
  if (c.includes('perpetual') || c.includes('derivative')) return `Deposit $${capital} of USDC as margin on ${name} and run one small delta-neutral hedge; volume, not PnL, is the usual qualifier.`;
  if (c.includes('prediction')) return `Fund $${capital} on ${name} and place small positions in several markets rather than one large bet.`;
  if (c.includes('insurance')) return `Buy $${capital} of cover from ${name} on ${chain} and renew it once before expiry.`;
  if (c.includes('chain') || c.includes('payments')) return `Bridge $${capital} to ${chain} and make weekly native transactions through ${name}'s own app.`;
  return `Deposit $${capital} of USDC into ${name} on ${chain} and keep the position open.`;
}
/** Six concrete steps derived from category, chain, TVL, age and likelihood. Never a name list. */
export function farmSteps(p: SnapshotProtocol, age: number | null, likelihood = 50): FarmStep[] {
  const chain = p.chains[0] ?? 'its main chain';
  const capital = capitalFor(p);
  const hold = age === null ? 45 : age < 180 ? 60 : age < 365 ? 45 : 30;
  const review = likelihood >= 65 ? 'Review weekly: likelihood is high, so be ready for a points snapshot.'
    : likelihood >= 45 ? 'Review monthly and top up only if TVL keeps growing.'
    : 'Review monthly; treat this as a cheap option, not a core position.';
  return [
    { text: 'Use a fresh wallet holding only farm funds, seed phrase offline, and check the app URL from the protocol\'s own site before connecting.', cost: 'under $3 of gas', time: '5 minutes' },
    { text: actionFor(p, capital, chain), cost: `$${capital} of capital plus about $${capital >= 150 ? 8 : 4} of gas`, time: '15 minutes to set up' },
    { text: `Repeat one qualifying action each week (deposit, borrow, swap or vote) so activity spans several snapshots, not one day.`, cost: 'about $2 of gas a week', time: '10 minutes a week' },
    { text: `Hold at least ${hold} days. ${review}`, cost: `the $${capital} stays in the position`, time: `${hold} days` },
    { text: 'Claim only from links the protocol itself publishes; never pay a fee to claim and never sign a permit you cannot read.', cost: 'no fee to check', time: '10 minutes' },
    { text: 'Log wallet, dates, amounts and transaction hashes so you can prove activity, repeat the position or unwind it cleanly.', cost: 'nothing but the log', time: '5 minutes' },
  ];
}

export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p) && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
    .slice(0, LIVE_ROWS)
    .map((p) => ({
      slug: p.slug, name: p.name, category: p.category, chains: p.chains, tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd, change_7d: p.change_7d,
      multiple: p.mcap_usd && p.tvl_usd ? round4(p.mcap_usd / p.tvl_usd) : null,
    }));
}

export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const pricing = peerPricing(snapshot);
  const board = buildBoard(snapshot, pricing);
  const live = liveRows(snapshot);
  const watch = new Set(snapshot.watchlist);
  const radar: RadarData = {
    as_of: snapshot.as_of, source: snapshot.source, floor_usd: snapshot.floor_usd,
    model_version: MODEL_VERSION, watchlist_size: snapshot.watchlist.length,
    board_size: board.length, early_size: board.filter((r) => !watch.has(r.slug)).length,
    live_size: live.length, global_median_multiple: pricing.globalMedian, peer_count: pricing.peerCount,
    category_multiples: [...pricing.byCategory.entries()]
      .map(([category, v]) => ({ category, peers: v.peers, median: v.median, used: v.used }))
      .sort((a, b) => b.peers - a.peers || (a.category < b.category ? -1 : 1)),
    rows: board.map((r) => {
      const { gecko_id: _g, symbol: _s, token_status: _t, ...rest } = r;
      return { ...rest, watchlist: watch.has(r.slug) };
    }),
    live,
  };
  return { board, radar };
}

export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { throw new SnapshotError('snapshot.json is not JSON'); }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug, name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return { as_of: o.as_of, source: o.source, floor_usd: o.floor_usd, protocols, watchlist: o.watchlist as string[] };
}

export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slugs: ${missing.slice(0, 5).join(', ')}`;
  if (board.length < 100) return `the board has ${board.length} rows, under 100`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) return 'all rows share the same implied value';
  for (const r of board) {
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `${r.slug} has ${r.farm_steps.length} farm steps`;
    for (const s of r.farm_steps) if (s.length < 20 || s.length > 600) return `${r.slug} has a farm step of ${s.length} characters`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has implied value ${r.implied_value_usd}`;
  }
  return null;
}

export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
