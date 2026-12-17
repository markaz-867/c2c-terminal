/**
 * C2C 传导台 2.0 · 全局强类型契约
 * 四态隔离：[C] 账本 VERIFIED / [S] 研究快照 / [L] 实时行情 / [NA] 缺失
 * 本文件只描述数据形状，不承载任何业务数值。
 */

export type DataState = 'C' | 'S' | 'L' | 'NA';
export type EvidenceGrade = 'F' | 'I' | 'O';
export type Direction = 'up' | 'down' | 'flat';
export type Regime = 'S0' | 'S1' | 'S2' | 'S3' | 'S4';
export type TrackTier = 'core' | 'adjacent' | 'peripheral';

export interface SnapshotIndexItem {
  date: string;
  file: string;
  quote_ts_bjt: string;
  is_intraday: boolean;
  total_codes: number;
  total_rows: number;
}

export interface SnapshotIndex {
  latest: string;
  snapshots: SnapshotIndexItem[];
}

/** 行情快照中的一行（个股 / ETF / 指数 / 代理 / L3 / 上游金属通用） */
export interface LiveEquityRow {
  code: string;
  name: string;
  quote_name?: string | null;
  date: string;
  last: number | null;
  prev_close: number | null;
  chg_pct: number | null;
  /** 年初至今 % —— YTD 列唯一合法来源 */
  ytd_pct: number | null;
  /** 近 60 日 % —— 近60日 列唯一合法来源 */
  d60_pct: number | null;
  hi52: number | null;
  lo52: number | null;
  /** 距 52 周高点 % —— 距52周高 列唯一合法来源 */
  dd_hi52_pct: number | null;
  up_lo52_pct: number | null;
  hi3y: number | null;
  lo3y: number | null;
  w3_pos_pct: number | null;
  pe_ttm: number | null;
  pb: number | null;
  cap_yi: number | null;
  float_cap_yi: number | null;
  kline_src: string;
  ytd_base?: number | null;
  d60_base?: number | null;
  bars?: number | null;
  sector?: string;
  app?: string;
  metal?: string;
  element?: string;
  group?: string;
  maps_to?: string;
  sector_idx?: number;
  app_idx?: number;
  metal_idx?: number;
  /** 非当日快照的独立时间角标（如上游收盘层未刷新），缺失时不显示 */
  asof_note?: string;
  ma20?: number | null;
  ma60?: number | null;
  ma20_slope_pct?: number | null;
  ma60_slope_pct?: number | null;
  above_ma20?: boolean | null;
  above_ma60?: boolean | null;
  bias_ma20_pct?: number | null;
  bias_ma20_z?: number | null;
  days_no_new_low?: number | null;
  vol_ratio_20_60?: number | null;
  amount_yi?: number | null;
  avg_amount_20d_yi?: number | null;
  turnover_pct?: number | null;
  vol20_ann_pct?: number | null;
  atr14_pct?: number | null;
  limit_up_60d?: number | null;
  rs5_kc50_pct?: number | null;
  rs20_kc50_pct?: number | null;
  ret20_series?: number[] | null;
  low_10d?: number | null;
  high_20d?: number | null;
  regime?: Regime | null;
  raw_regime?: Regime | null;
  regime_confirmed?: boolean;
  track_tier?: TrackTier;
  is_cyclical?: boolean;
}

export interface SectorRegime {
  name: string;
  layer: 'L2' | 'L3';
  breadth_ma20_pct: number | null;
  avg_chg_pct: number | null;
  avg_drawdown_pct: number | null;
  regime: Regime;
  raw_regime?: Regime | null;
  action: string;
  invalidation?: string;
  sample_size?: number;
}

export interface StockTag {
  code?: string;
  track_tier: TrackTier;
  is_cyclical: boolean;
  role_note: string;
}

export type StockTags = Record<string, StockTag>;

export interface ScreenerConfig {
  minAmountYi: number;
  minCapYi: number;
  excludeLosses: boolean;
  includeS0: boolean;
  topN: 5 | 10 | 15;
  trackTier: 'all' | 'core_adjacent' | TrackTier;
}

export interface ScreenerSubscores {
  momentum: number | null;
  valuation: number | null;
  price: number | null;
  riskLiquidity: number | null;
}

export interface ScreenerCandidate {
  row: LiveEquityRow;
  score: number;
  subscores: ScreenerSubscores;
  regime: Regime | null;
  sector: string;
  entryCondition: string;
  invalidation: string;
  tag: StockTag;
}

export interface ExcludedStock {
  row: LiveEquityRow;
  reasons: string[];
}

export interface CorrelationMatrix {
  labels: string[];
  matrix: Array<Array<number | null>>;
  valid: boolean;
  message?: string;
}

export interface ScreenerResult {
  candidates: ScreenerCandidate[];
  excluded: ExcludedStock[];
  correlation: CorrelationMatrix;
  concentrationAlerts: string[];
}

export interface L3AppDef {
  name: string;
  stock_codes: string[];
  etf_codes: string[];
}

export interface L3Block {
  universe_path: string;
  apps: L3AppDef[];
  stocks: LiveEquityRow[];
  etfs: LiveEquityRow[];
  stock_unique: LiveEquityRow[];
  etf_unique: LiveEquityRow[];
  by_app_stocks: LiveEquityRow[][];
  by_app_etfs: LiveEquityRow[][];
}

export interface MetalBlock {
  universe_path: string;
  ref_path: string;
  metals: string[];
  stocks: LiveEquityRow[];
  etfs: LiveEquityRow[];
  stock_unique: LiveEquityRow[];
  etf_unique: LiveEquityRow[];
  by_metal_stocks: LiveEquityRow[][];
  caliber: string;
}

export interface SnapshotMeta {
  asof_date: string;
  quote_date: string;
  kline_last_date: string;
  kline_sources: Record<string, number>;
  window_caliber: string;
  quote_ts: number;
  quote_ts_bjt: string;
  quote_ts_source: string;
  is_intraday?: boolean;
  tx_quote_rows: number;
  quote_kind: string;
  state: string;
  sources: string[];
  l3_universe: Record<string, unknown>;
  l3_caliber: string;
  reuse_caliber: string;
  valuation_caliber: string;
  windows: { w52: number; w3y: number; d60: number };
  no_fabrication: string;
  name_guard: string;
  name_mismatch: number;
  name_mismatch_detail: unknown[];
  counts: Record<string, number>;
}

export interface SnapshotData {
  _meta: SnapshotMeta;
  stocks: LiveEquityRow[];
  etfs: LiveEquityRow[];
  etf_proxy: LiveEquityRow[];
  indices: LiveEquityRow[];
  l3: L3Block;
  metal: MetalBlock;
  _derived?: {
    regime?: Record<string, Regime>;
    sector_regimes?: SectorRegime[];
  };
}

export interface DeltaIndexRow {
  code: string;
  name: string;
  last: number | null;
  chg_pct: number | null;
}

export interface DeltaMoverRow {
  code: string;
  name: string;
  layer: string;
  tag: string;
  last: number | null;
  chg_pct: number | null;
  dd_hi52_pct: number | null;
  pe_ttm: number | null;
}

export interface DeltaLatest {
  asof_date: string;
  quote_ts_bjt: string;
  compare_base: string;
  is_intraday: boolean;
  indices: DeltaIndexRow[];
  top_gainers: DeltaMoverRow[];
  top_losers: DeltaMoverRow[];
  deepest_drawdown: DeltaMoverRow[];
}

export interface L1Observation {
  id: string;
  title: string;
  entity: string;
  value_display: string;
  value_num: number | null;
  direction: Direction;
  period: string;
  published_at: string;
  source: string;
  evidence_id: string;
  verify_level: string;
  remark: string;
  state: DataState;
}

export interface LedgerFact {
  title: string;
  summary: string;
  detail: string;
  state: DataState;
}

export interface ConductionEdge {
  id: string;
  fromLayer: 'L1' | 'L2' | 'L3';
  fromId: string;
  toLayer: 'L2' | 'L3' | 'L4';
  toId: string;
  /** 结构映射权重（1-5），非实证弹性 */
  weight: number;
  mechanism: string;
  state: DataState;
}

export interface LedgerVerified {
  _meta: { state: DataState; note: string };
  l1: L1Observation[];
  l2_verified_by_sector: Record<string, LedgerFact[]>;
  l3_verified: LedgerFact[];
  conduction_edges: ConductionEdge[];
}

export interface CatalystItem {
  id: string;
  sector: string;
  title: string;
  window: string;
  grade: EvidenceGrade;
  isKey: boolean;
  detail: string;
  source: string;
  state: 'S' | 'C';
}

export interface BacktestHorizonStats {
  avg_ret_pct: number | null;
  excess_kc50_pct: number | null;
  excess_pool_pct: number | null;
  win_rate_kc50_pct: number | null;
  n: number;
  sample_sufficient: boolean;
  note: string;
}
export interface SignalTransition { name: string; layer: 'L2' | 'L3'; from: Regime; to: Regime }
export interface SignalCandidateRecord {
  code: string; name: string; sector: string; score: number; regime: Regime | null;
}
export interface SignalRecord {
  date: string;
  score_mode?: 'full_4d' | 'price_only_3d';
  top_candidates: SignalCandidateRecord[];
  sector_regimes: Array<{ name: string; layer: 'L2' | 'L3'; regime: Regime; breadth_ma20_pct: number | null }>;
}
export interface BacktestSummary {
  _meta: { generated_at: string; source: string };
  horizons: Record<'T+5' | 'T+20' | 'T+60', BacktestHorizonStats>;
  regime_transitions: SignalTransition[];
  recent_records: SignalRecord[];
  excluded_dates?: Array<{ date: string; reason: string }>;
  comparability_note?: string;
  horizons_by_mode?: Partial<Record<'full_4d' | 'price_only_3d', Record<'T+5' | 'T+20' | 'T+60', BacktestHorizonStats>>>;
}

export type AlertPoolType = 'breakout' | 'bottoming' | 'catalyst';
export interface AlertMarketGate {
  mode: 'defensive' | 'cautious' | 'constructive';
  label: string;
  message: string;
  s0_count: number;
  total_sectors: number;
  s0_ratio: number;
}
export interface AlertCandidateItem {
  code: string; name: string; sector: string; track_tier: TrackTier;
  primary_pool: AlertPoolType; matched_pools: AlertPoolType[]; score: number;
  regime: Regime; last: number | null; chg_pct: number | null;
  avg_amount_20d_yi: number | null; stop_price: number | null;
  invalidation: string; trigger_reasons: string[];
}
export interface AlertInvalidatedItem {
  code: string; name: string; date: string; exit_date: string | null;
  exit_price: number | null; ret_pct: number | null; days_held: number | null;
  exit_reason: string;
}
export interface AlertTrackingItem {
  code: string; name: string; sector: string; primary_pool: AlertPoolType;
  date: string; entry_price: number | null; current_price: number | null;
  current_ret_pct: number | null; days_held: number | null;
  current_regime: Regime; invalidation: string;
}
export interface AlertHistoryStat {
  avg_excess_kc50_pct: number | null; win_rate_pct: number | null; n: number;
  sample_sufficient: boolean; note: string;
}
export interface AlertHistoryItem {
  date: string; event: 'new_alert' | 'invalidated'; code: string; name: string;
  primary_pool: AlertPoolType; entry_price?: number | null; exit_price?: number | null;
  last?: number | null; ret_pct?: number | null; invalidation?: string;
  exit_reason?: string; [key: string]: unknown;
}
export interface AlertsLatestData {
  asof_date: string; is_intraday: boolean; market_gate: AlertMarketGate;
  new_alerts: AlertCandidateItem[]; invalidated_today: AlertInvalidatedItem[];
  tracking_watchlist: AlertTrackingItem[];
  history_stats: { 'T+5': AlertHistoryStat; 'T+20': AlertHistoryStat };
  recent_history: AlertHistoryItem[]; disclaimer: string;
}
export interface AlertPoolRule {
  label: string; enabled: boolean; tiers: TrackTier[]; min_amount_20d_yi: number;
  min_cap_yi: number; exclude_losses: boolean; min_score?: number;
  volume_boost_ratio?: number; max_bias_ma20_z?: number; require_rs_positive?: boolean;
  max_dd_hi52_pct?: number; max_stop_distance_pct?: number;
  catalyst_window_days?: number; min_sector_car_pct?: number;
}
export interface AlertRulesConfig {
  _meta: { version: string; updated_at: string; note: string };
  market_gate: { s0_ratio_defensive: number; s0_ratio_cautious: number; max_per_sector: number; max_total_new_alerts: number; cooldown_days: number };
  pools: Record<AlertPoolType, AlertPoolRule>;
}

export type CatalystStatusValue = 'upcoming' | 'overdue_review' | 'ongoing' | 'realized' | 'missed' | 'delayed';
export interface CatalystStatusItem { status: CatalystStatusValue; due_date: string | null; updated_at: string; note: string }
export interface CatalystStatusMap {
  _meta: { asof_date: string; note: string };
  items: Record<string, CatalystStatusItem>;
}

export interface EventCarStats {
  mean_car_pct: number | null; median_car_pct: number | null; win_rate_pct: number | null;
  n: number; sample_sufficient: boolean; note: string;
  t_stat?: number | null; df?: number | null; p_value?: number | null; p_bh?: number | null; p_bonf?: number | null;
  ci95_low?: number | null; ci95_high?: number | null; significant_05?: boolean; significant_fdr_05?: boolean; significant_bonf_05?: boolean;
  placebo_mean_car_pct?: number | null; excess_over_placebo_pct?: number | null; placebo_p_value?: number | null; benchmark?: string;
}
export interface EventCarGroup { window_0_1: EventCarStats; window_0_5: EventCarStats; window_0_20: EventCarStats }
export interface DivergenceItem {
  sector: string; layer: 'L2' | 'L3'; sample_size: number;
  avg_d60_pct: number | null; kc50_d60_pct: number | null; excess_d60_vs_kc50_pct: number | null;
  avg_dd_hi52_pct: number | null; avg_rs20_kc50_pct: number | null; median_pe_ttm: number | null;
  regime: Regime | null; breadth_ma20_pct: number | null; divergence_label: string;
}
export interface EventStudyCarData {
  _meta: { generated_at: string; source: string; benchmark?: string; benchmarks?: Record<string, string>; methodology?: string; cost_note?: string; event_count?: number; effective_seasons?: number; signal_distribution?: Record<string, number>; bias_disclosure?: string };
  matrices: Record<string, Record<'season_clustered' | 'all_events' | 'capex_up' | 'nvda_only', EventCarGroup>>;
  divergence_summary: { asof_date: string; kc50_d60_pct: number | null; items: DivergenceItem[]; note: string };
}

export interface BoardKpi { lab: string; val: string; note: string }
export interface BoardMod {
  h2: string;
  cap: string;
  lede: string;
  hint: string;
  takeaway: unknown[];
  legend: string[];
  kinds: string[];
}
export interface L2Board {
  title: string;
  sub: string;
  meta: string[];
  kpis: BoardKpi[];
  mods: BoardMod[];
  footer: string;
}
export interface MatrixCell {
  title: string;
  color: string;
  status: string;
  who: string;
  grade: string;
  detail: string;
  source: string;
  state: DataState;
}

export interface BoardsData {
  _meta: {
    l2_sectors_count: number;
    ref_asof: string;
    metal_asof: string;
    state: DataState;
  };
  l2_boards: L2Board[];
  catalysts: CatalystItem[];
  matrices_by_sector: Record<string, MatrixCell[]>;
  universes: Record<string, Record<string, unknown>>;
}

export interface WarningItem { key: string; text: string }
export interface DataSourceItem {
  idx: number | string;
  path: string;
  type: string;
  state: string;
  registry?: string;
  desc: string;
}
export interface MetaContract {
  warnings: WarningItem[];
  data_sources: DataSourceItem[];
  release_gate: string;
  ledger_rows: number;
}

export interface Trend12mData {
  _meta: { state: DataState; source: string; window: string; base: string };
  months: string[];
  normalized: Record<string, number[]>;
  monthly_chg_pct: Record<string, number[]>;
}

export interface AnnualYear {
  trading_days: number;
  annual_low: number;
  annual_low_date: string;
  annual_high: number;
  annual_high_date: string;
  low_window_start: string;
  low_window_end: string;
  low_band_low: number;
  low_band_high: number;
  high_window_start: string;
  high_window_end: string;
  high_band_low: number;
  high_band_high: number;
}
export interface AnnualIndex {
  code: string;
  secid: string;
  kind: string;
  data_start: string;
  years: Record<string, AnnualYear>;
}
export interface AnnualLive {
  last_date: string;
  last_close: number;
  ytd_low_close: number;
  ytd_low_date: string;
  ytd_high_close: number;
  ytd_high_date: string;
  dist_low_pct: number;
  dist_high_pct: number;
  low_anchor: number;
  high_anchor: number;
  zone: string;
}
export interface UpstreamAnnual {
  meta: { alpha: number; beg: string; end: string; gen_date: string };
  indices: Record<string, AnnualIndex>;
  live: Record<string, AnnualLive>;
}

export interface ThermoItem {
  name: string;
  code: string;
  group: string;
  last_close: number;
  w3_pos_pct: number;
  dd_hi3y_pct: number;
  up_lo3y_pct: number;
  range_text: string;
  asof: string;
  state: DataState;
}

/** 右侧抽屉载荷：标的 / 证据 / 催化 三态 */
export interface L2VisualLayer {
  name: string;
  stage: string;
  pct: number;
  pct_label: string;
  color: string;
  who: string;
  verdict: string;
  grade: string;
  title: string;
  body: string;
}

export interface L2ModuleVisual {
  svgs: string[];
  layers: L2VisualLayer[];
}

export interface L2VisualsData {
  _meta: {
    state: string;
    source: string;
    svg_count: number;
    layer_modules: number;
    layer_items: number;
  };
  by_sector: Record<string, Record<string, L2ModuleVisual>>;
}

export type DrawerPayload =
  | { kind: 'equity'; row: LiveEquityRow; note?: string }
  | {
      kind: 'evidence';
      title: string;
      state: DataState;
      grade?: string;
      detail: string;
      source?: string;
      id?: string;
      published_at?: string;
    }
  | { kind: 'catalyst'; item: CatalystItem };

/** 时光机对比模式 */
export type CompareMode =
  | { kind: 'none' }
  | { kind: 'prev_close' }
  | { kind: 'snapshot'; baseDate: string };

export type SearchKind = 'equity' | 'sector' | 'app' | 'metal' | 'l1' | 'catalyst';

/** 全局闪电检索结果（payload 全部来自真实 JSON 或真实行情行） */
export interface SearchResult {
  id: string;
  kind: SearchKind;
  title: string;
  sub: string;
  keywords: string;
  payload: DrawerPayload;
  /** 非标的类结果需要跳转到对应工作台 */
  action?: 'l2' | 'l3' | 'metal' | 'chain';
  target?: string;
}

export type SearchPreset = 'drawdown' | 'lowpe' | 'gainers' | 'losers' | 'low3y';
