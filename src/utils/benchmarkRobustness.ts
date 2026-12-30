export interface AuditTradeRow {
  code?: string;
  signal_date: string;
  entry_date?: string;
  exit_date?: string;
  net_return: number;
  hold_days?: number;
}

export interface UnderwaterStatus {
  peakDate: string;
  peakNav: number;
  currentDate: string;
  currentNav: number;
  drawdownPct: number;
  unrecoveredDays: number;
  isUnderwater: boolean;
}

export function computeUnderwaterStatus(dates: string[], navs: number[]): UnderwaterStatus | null {
  if (!dates.length || dates.length !== navs.length) return null;
  let peakIdx = 0;
  for (let i = 1; i < navs.length; i++) {
    if (navs[i] > navs[peakIdx]) peakIdx = i;
  }
  const lastIdx = navs.length - 1;
  const peakNav = navs[peakIdx];
  const currentNav = navs[lastIdx];
  if (!Number.isFinite(peakNav) || peakNav <= 0 || !Number.isFinite(currentNav)) return null;
  const drawdownPct = (currentNav / peakNav - 1) * 100;
  const peakMs = Date.parse(`${dates[peakIdx]}T00:00:00Z`);
  const curMs = Date.parse(`${dates[lastIdx]}T00:00:00Z`);
  const unrecoveredDays = Number.isFinite(peakMs) && Number.isFinite(curMs)
    ? Math.max(0, Math.round((curMs - peakMs) / 86400000))
    : 0;
  return {
    peakDate: dates[peakIdx],
    peakNav,
    currentDate: dates[lastIdx],
    currentNav,
    drawdownPct,
    unrecoveredDays,
    isUnderwater: drawdownPct < -0.05,
  };
}

export interface TrimRobustnessRow {
  dropTopK: number;
  remainingCount: number;
  trimmedMeanPct: number | null;
  topKProfitSharePct: number | null;
}

export function computeConcentrationRobustness(trades: AuditTradeRow[], ks: number[] = [5, 10, 25]): {
  totalCount: number;
  allMeanPct: number | null;
  rows: TrimRobustnessRow[];
} {
  const returns = trades.map((t) => t.net_return * 100).filter((v) => Number.isFinite(v));
  const totalCount = returns.length;
  if (!totalCount) return { totalCount: 0, allMeanPct: null, rows: [] };
  const sortedDesc = [...returns].sort((a, b) => b - a);
  const totalSum = sortedDesc.reduce((a, b) => a + b, 0);
  const allMeanPct = totalSum / totalCount;
  const rows = ks
    .filter((k) => k < totalCount)
    .map((k) => {
      const topSum = sortedDesc.slice(0, k).reduce((a, b) => a + b, 0);
      const rest = sortedDesc.slice(k);
      const restMean = rest.length ? rest.reduce((a, b) => a + b, 0) / rest.length : null;
      return {
        dropTopK: k,
        remainingCount: rest.length,
        trimmedMeanPct: restMean,
        topKProfitSharePct: totalSum > 0 ? (topSum / totalSum) * 100 : null,
      };
    });
  return { totalCount, allMeanPct, rows };
}

export interface QuarterlyTradeStat {
  quarter: string;
  count: number;
  meanPct: number;
}

export function computeQuarterlyTradeMeans(trades: AuditTradeRow[]): QuarterlyTradeStat[] {
  const buckets = new Map<string, number[]>();
  for (const t of trades) {
    const m = /^(\d{4})-(\d{2})/.exec(t.signal_date ?? '');
    if (!m || !Number.isFinite(t.net_return)) continue;
    const q = Math.floor((Number(m[2]) - 1) / 3) + 1;
    const key = `${m[1]}Q${q}`;
    const list = buckets.get(key) ?? [];
    list.push(t.net_return * 100);
    buckets.set(key, list);
  }
  return [...buckets.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([quarter, vals]) => ({
      quarter,
      count: vals.length,
      meanPct: vals.reduce((a, b) => a + b, 0) / vals.length,
    }));
}
