import type {
  CorrelationMatrix,
  ExcludedStock,
  LiveEquityRow,
  Regime,
  ScreenerCandidate,
  ScreenerConfig,
  ScreenerResult,
  ScreenerSubscores,
  StockTag,
  StockTags,
} from '../types/c2c';

export const DEFAULT_SCREENER_CONFIG: ScreenerConfig = {
  minAmountYi: 1,
  minCapYi: 80,
  excludeLosses: true,
  includeS0: false,
  topN: 10,
  trackTier: 'core',
};

export interface RegimeMeta {
  name: string;
  color: string;
  action: string;
  invalidation: string;
}

export const REGIME_META: Record<Regime, RegimeMeta> = {
  S0: {
    name: '下跌趋势', color: '#64748B', action: '仅观察，不新建仓',
    invalidation: '站回 MA60 且斜率转正，或不再满足持续破位条件',
  },
  S1: {
    name: '筑底观察', color: '#B8791B', action: '纳入观察，防破位',
    invalidation: '再次创近 10 日新低，或量能继续恶化',
  },
  S2: {
    name: '企稳确认', color: '#185FA5', action: '候选重点关注',
    invalidation: '跌回 MA20 且相对科创 50 转弱，状态退回 S0',
  },
  S3: {
    name: '右侧上行', color: '#D7263D', action: '趋势持有 / 移动止盈跟踪',
    invalidation: '跌回 MA60 且 MA60 斜率转负，状态退回 S0',
  },
  S4: {
    name: '过热警示', color: '#7C3AED', action: '不追高，警惕兑现风险',
    invalidation: '偏离 MA20 收敛或 3 年位置回到 90 以下',
  },
};

export function getRegimeMeta(regime: Regime | null | undefined): RegimeMeta | null {
  return regime ? REGIME_META[regime] : null;
}

export function classifyRegime(row: Pick<LiveEquityRow, 'bias_ma20_z' | 'w3_pos_pct' | 'above_ma20' | 'above_ma60' | 'ma20_slope_pct' | 'ma60_slope_pct' | 'rs5_kc50_pct' | 'up_lo52_pct' | 'days_no_new_low' | 'vol_ratio_20_60'>): Regime {
  if ((row.bias_ma20_z != null && row.bias_ma20_z >= 2) || (row.w3_pos_pct != null && row.w3_pos_pct >= 90)) return 'S4';
  if (row.above_ma60 === true && row.ma60_slope_pct != null && row.ma60_slope_pct >= 0) return 'S3';
  if (row.above_ma20 === true && row.ma20_slope_pct != null && row.ma20_slope_pct >= 0 && row.rs5_kc50_pct != null && row.rs5_kc50_pct > 0) return 'S2';
  if ((row.up_lo52_pct != null && row.up_lo52_pct <= 15 && row.days_no_new_low != null && row.days_no_new_low >= 10) || (row.vol_ratio_20_60 != null && row.vol_ratio_20_60 < 0.85)) return 'S1';
  return 'S0';
}

function finite(value: number | null | undefined): number | null {
  return value != null && Number.isFinite(value) ? value : null;
}

function sectorOf(row: LiveEquityRow): string {
  return row.sector ?? (row.metal ? '上游小金属材料' : row.app ?? row.group ?? '未归属');
}

function tagOf(row: LiveEquityRow, tags: StockTags): StockTag {
  return tags[row.code] ?? {
    track_tier: 'peripheral',
    is_cyclical: false,
    role_note: '当前快照未提供结构化产业链标签。',
  };
}

function isBottoming(row: LiveEquityRow): boolean {
  return Boolean(
    (row.up_lo52_pct != null && row.up_lo52_pct <= 15 && row.days_no_new_low != null && row.days_no_new_low >= 10)
      || (row.vol_ratio_20_60 != null && row.vol_ratio_20_60 < 0.85),
  );
}

type NumericField = keyof Pick<LiveEquityRow, 'rs5_kc50_pct' | 'rs20_kc50_pct' | 'up_lo52_pct' | 'pe_ttm' | 'pb' | 'w3_pos_pct' | 'dd_hi52_pct' | 'avg_amount_20d_yi' | 'vol20_ann_pct'>;

function percentileRanks(rows: LiveEquityRow[], field: NumericField, higherIsBetter: boolean): Map<string, number> {
  const values = rows
    .map((row) => ({ code: row.code, value: finite(row[field] as number | null | undefined) }))
    .filter((item): item is { code: string; value: number } => item.value != null);
  const ranks = new Map<string, number>();
  values.forEach((item) => {
    const less = values.filter((other) => other.value < item.value).length;
    const equal = values.filter((other) => other.value === item.value).length;
    const percentile = values.length <= 1 ? 50 : ((less + (equal - 1) / 2) / (values.length - 1)) * 100;
    ranks.set(item.code, higherIsBetter ? percentile : 100 - percentile);
  });
  return ranks;
}

function dimensionScore(row: LiveEquityRow, factors: Array<{ field: NumericField; weight: number; higher: boolean }>, ranks: Map<NumericField, Map<string, number>>): number | null {
  const available = factors
    .map((factor) => ({ factor, value: ranks.get(factor.field)?.get(row.code) ?? null }))
    .filter((item): item is { factor: { field: NumericField; weight: number; higher: boolean }; value: number } => item.value != null);
  if (!available.length) return null;
  const weight = available.reduce((sum, item) => sum + item.factor.weight, 0);
  return available.reduce((sum, item) => sum + item.value * item.factor.weight, 0) / weight;
}

export function scoreCandidate(row: LiveEquityRow, peers: LiveEquityRow[], tag: StockTag): ScreenerSubscores {
  const rankFields: Array<{ field: NumericField; higher: boolean }> = [
    { field: 'rs5_kc50_pct', higher: true }, { field: 'rs20_kc50_pct', higher: true }, { field: 'up_lo52_pct', higher: true },
    { field: 'pe_ttm', higher: false }, { field: 'pb', higher: false }, { field: 'w3_pos_pct', higher: false },
    { field: 'dd_hi52_pct', higher: true }, { field: 'avg_amount_20d_yi', higher: true }, { field: 'vol20_ann_pct', higher: false },
  ];
  const ranks = new Map<NumericField, Map<string, number>>();
  rankFields.forEach(({ field, higher }) => ranks.set(field, percentileRanks(peers, field, higher)));

  const valuationFactors = tag.is_cyclical
    ? [{ field: 'pe_ttm' as const, weight: 0.15, higher: false }, { field: 'pb' as const, weight: 0.45, higher: false }, { field: 'w3_pos_pct' as const, weight: 0.4, higher: false }]
    : [{ field: 'pe_ttm' as const, weight: 0.5, higher: false }, { field: 'pb' as const, weight: 0.5, higher: false }];
  return {
    momentum: dimensionScore(row, [
      { field: 'rs5_kc50_pct', weight: 1, higher: true }, { field: 'rs20_kc50_pct', weight: 1, higher: true }, { field: 'up_lo52_pct', weight: 1, higher: true },
    ], ranks),
    valuation: dimensionScore(row, valuationFactors, ranks),
    price: dimensionScore(row, [
      { field: 'w3_pos_pct', weight: 0.65, higher: false }, { field: 'dd_hi52_pct', weight: 0.35, higher: true },
    ], ranks),
    riskLiquidity: dimensionScore(row, [
      { field: 'avg_amount_20d_yi', weight: 0.55, higher: true }, { field: 'vol20_ann_pct', weight: 0.45, higher: false },
    ], ranks),
  };
}

function totalScore(subscores: ScreenerSubscores): number | null {
  const weighted: Array<[number | null, number]> = [
    [subscores.momentum, 0.35], [subscores.valuation, 0.25], [subscores.price, 0.2], [subscores.riskLiquidity, 0.2],
  ];
  const available = weighted.filter(([, value]) => value != null) as Array<[number, number]>;
  if (!available.length) return null;
  const weights = available.reduce((sum, [, weight]) => sum + weight, 0);
  return available.reduce((sum, [value, weight]) => sum + value * weight, 0) / weights;
}

function entryCondition(row: LiveEquityRow): string {
  const state = row.regime ? REGIME_META[row.regime].name : '状态数据齐备后';
  return `观察 ${state} 延续；价格站稳 MA20${row.rs5_kc50_pct != null ? ' 且相对科创50不转弱' : ''}。`;
}

function invalidation(row: LiveEquityRow): string {
  const level = row.ma60 != null ? `MA60（${row.ma60.toFixed(2)}）` : 'MA60';
  return `价格跌破 ${level}，且择时状态退回 S0；满足双重条件才视为失效。`;
}

export function pearsonCorrelation(left: number[], right: number[]): number | null {
  const length = Math.min(left.length, right.length);
  if (length < 2) return null;
  const a = left.slice(-length);
  const b = right.slice(-length);
  const meanA = a.reduce((sum, value) => sum + value, 0) / length;
  const meanB = b.reduce((sum, value) => sum + value, 0) / length;
  const denomA = Math.sqrt(a.reduce((sum, value) => sum + (value - meanA) ** 2, 0));
  const denomB = Math.sqrt(b.reduce((sum, value) => sum + (value - meanB) ** 2, 0));
  if (denomA === 0 || denomB === 0) return null;
  return a.reduce((sum, value, index) => sum + (value - meanA) * (b[index] - meanB), 0) / (denomA * denomB);
}

export function computeCorrelationMatrix(rows: LiveEquityRow[]): CorrelationMatrix {
  const validRows = rows.filter((row) => row.ret20_series != null && row.ret20_series.length >= 2);
  if (validRows.length < 2) return { labels: [], matrix: [], valid: false, message: '刷新前复权量价数据后自动激活' };
  const matrix = validRows.map((left) => validRows.map((right) => pearsonCorrelation(left.ret20_series ?? [], right.ret20_series ?? [])));
  return { labels: validRows.map((row) => `${row.name} ${row.code}`), matrix, valid: true };
}

export const correlationMatrix = computeCorrelationMatrix;

export function runScreener(rows: LiveEquityRow[], tags: StockTags, config: Partial<ScreenerConfig> = {}): ScreenerResult {
  const options = { ...DEFAULT_SCREENER_CONFIG, ...config };
  const unique = Array.from(new Map(rows.map((row) => [row.code, row])).values());
  const excluded: ExcludedStock[] = [];
  const eligible: LiveEquityRow[] = [];
  unique.forEach((row) => {
    const tag = tagOf(row, tags);
    const reasons: string[] = [];
    if (options.trackTier !== 'all' && tag.track_tier !== options.trackTier) reasons.push(`层级为 ${tag.track_tier === 'core' ? '主线' : '外围'}`);
    if (row.avg_amount_20d_yi != null && row.avg_amount_20d_yi < options.minAmountYi) reasons.push(`20日均成交额 ${row.avg_amount_20d_yi.toFixed(2)}亿低于 ${options.minAmountYi.toFixed(2)}亿`);
    if (row.cap_yi != null && row.cap_yi < options.minCapYi) reasons.push(`总市值 ${row.cap_yi.toFixed(2)}亿低于 ${options.minCapYi.toFixed(2)}亿`);
    if (options.excludeLosses && row.pe_ttm != null && row.pe_ttm < 0) reasons.push('PE(TTM) 为负，亏损股过滤');
    if (!options.includeS0 && row.regime === 'S0' && !isBottoming(row)) reasons.push('S0 持续破位且未满足 S1 筑底条件');
    if (reasons.length) excluded.push({ row, reasons });
    else eligible.push(row);
  });

  const groups = new Map<string, LiveEquityRow[]>();
  eligible.forEach((row) => {
    const key = sectorOf(row);
    groups.set(key, [...(groups.get(key) ?? []), row]);
  });
  const candidates: ScreenerCandidate[] = [];
  groups.forEach((peers) => peers.forEach((row) => {
    const tag = tagOf(row, tags);
    const subscores = scoreCandidate(row, peers, tag);
    const score = totalScore(subscores);
    if (score == null) return;
    candidates.push({
      row, score, subscores, regime: row.regime ?? null, sector: sectorOf(row),
      entryCondition: entryCondition(row), invalidation: invalidation(row), tag,
    });
  }));
  candidates.sort((a, b) => b.score - a.score);
  const selected = candidates.slice(0, options.topN);
  const concentrationAlerts = Array.from(new Set(selected.map((candidate) => candidate.sector)))
    .map((sector) => ({ sector, count: selected.filter((candidate) => candidate.sector === sector).length }))
    .filter((item) => selected.length > 0 && item.count / selected.length > 0.4)
    .map((item) => `赛道集中度提醒：${item.sector} 占候选池 ${Math.round(item.count / selected.length * 100)}%，超过 40%`);
  return { candidates: selected, excluded, correlation: computeCorrelationMatrix(selected.map((candidate) => candidate.row)), concentrationAlerts };
}
