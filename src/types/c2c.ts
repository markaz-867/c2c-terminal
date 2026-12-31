export type WorkspaceId = 'action' | 'radar' | 'explorer' | 'lab';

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
  shrink_5_20?: number | null;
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
  crowd_pct?: number | null;
  crowd_alert?: boolean;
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
  futures?: LiveEquityRow[];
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
  _meta: { generated_at: string; source: string; entry_price_basis?: string; zero_lookahead?: boolean };
  horizons: Record<'T+5' | 'T+20' | 'T+60', BacktestHorizonStats>;
  regime_transitions: SignalTransition[];
  recent_records: SignalRecord[];
  excluded_dates?: Array<{ date: string; reason: string }>;
  comparability_note?: string;
  horizons_by_mode?: Partial<Record<'full_4d' | 'price_only_3d', Record<'T+5' | 'T+20' | 'T+60', BacktestHorizonStats>>>;
}

export type AlertPoolType = 'trend_pullback' | 'breakout' | 'bottoming' | 'catalyst';
export interface AlertMarketGate {
  mode: 'active' | 'defensive' | 'cautious' | 'constructive';
  label: string;
  message: string;
  s0_count: number;
  total_sectors: number;
  s0_ratio: number;
  stock_s0_count?: number;
  stock_total?: number;
  stock_s0_ratio?: number;
  gross_cap?: number;
  ma60_up_cnt?: number | null;
  ma20_up_cnt?: number | null;
}
export interface InvalidationSpec {
  regime: Regime; atr14_pct: number | null; atr_stop: number | null;
  low_10d: number | null; ma20: number | null; ma20_consec_days: 1 | 2 | null;
  ma60: number | null; trailing_high: number | null; trailing_stop: number | null;
  allow_s0_exit: boolean; primary_stop_price: number | null;
}
export interface AlertEntryPlan {
  execution_stage: 'intraday_preview' | 'confirmed_close';
  action_window: string;
  action_window_short: string;
  reference_price: number;
  price_low: number;
  price_high: number;
  band_pct: number;
  abort_below: number | null;
  no_chase_above_pct: number;
  discipline_note: string;
}

export interface AlertCandidateItem {
  entry_plan?: AlertEntryPlan | null;
  invalidation_spec?: InvalidationSpec;
  code: string; name: string; sector: string; track_tier: TrackTier;
  primary_pool: AlertPoolType; matched_pools: AlertPoolType[]; score: number;
  regime: Regime; last: number | null; chg_pct: number | null;
  avg_amount_20d_yi: number | null; stop_price: number | null;
  invalidation: string; trigger_reasons: string[];
  sector_regime?: string; sector_crowd_pct?: number | null; shrink_5_20?: number | null; tp_score?: number | null;
  engine_bucket?: 'overseas' | 'domestic' | 'resource' | 'app';
  suggested_weight_pct?: number | null; atr14_pct?: number | null;
}
export interface AlertInvalidatedItem {
  code: string; name: string; date: string; exit_date: string | null;
  exit_price: number | null; ret_pct: number | null; days_held: number | null;
  exit_reason: string;
  trigger_date?: string; fill_date?: string; fill_price?: number; exit_basis?: 'next_open';
}
export interface AlertTrackingItem {
  invalidation_spec?: InvalidationSpec;
  code: string; name: string; sector: string; primary_pool: AlertPoolType;
  date: string; entry_price: number | null; current_price: number | null;
  signal_price?: number | null; fill_price?: number | null; fill_status?: string | null;
  current_ret_pct: number | null; days_held: number | null;
  current_regime: Regime; invalidation: string;
  fill_date?: string; post_entry_high?: number;
  pending_exit_from?: string; pending_exit_reason?: string; exit_status?: 'pending_next_open';
  suggested_min_hold_days?: number;
}
export interface AlertHistoryStat {
  caliber?: 'alerts_only_with_early_exit'; closed_early_n?: number; avg_ret_pct?: number | null;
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
  tracking_watchlist: AlertTrackingItem[]; pending_exits?: AlertTrackingItem[];
  history_stats?: { 'T+5'?: AlertHistoryStat; 'T+20'?: AlertHistoryStat };
  recent_history?: AlertHistoryItem[]; disclaimer: string;
  corr_deduped?: Array<{ code: string; name?: string; sector?: string; conflict_with?: string; corr: number }>;
  crowd_blocked?: Array<{ code: string; name?: string; sector?: string; regime?: string; crowd_pct?: number; reason?: string }>;
}

export interface StockAnnouncementItem {
  code: string;
  name: string;
  risk_level: 'risk' | 'positive' | 'neutral';
  badge: string;
  notice_date: string;
  title: string;
  url: string;
  art_code: string;
  state: 'L';
}

export interface IndustryIntelItem {
  id: string;
  title: string;
  title_zh: string;
  summary_zh: string;
  impact_zh: string;
  future_event?: string;
  layer: string;
  sector: string;
  engine_bucket: 'overseas' | 'domestic' | 'resource' | 'macro' | string;
  importance: number;
  source: string;
  published_at: string;
  url: string;
  matched_keywords: string[];
  state: 'O';
}

export interface IntelLatestData {
  _meta: {
    asof_date: string;
    generated_at_bjt: string;
    state_note: string;
    llm_mode: string;
    source_health: {
      announcements_ok: boolean;
      cn_feeds_ok: boolean;
      us_feeds_ok: boolean;
      errors: string[];
    };
  };
  stock_announcements: StockAnnouncementItem[];
  industry_intel: IndustryIntelItem[];
  proposal_summary: { pending_count: number; new_today_count: number };
}

export interface CatalystProposalItem {
  id: string;
  title: string;
  sector: string;
  layer: string;
  due_date: string;
  date_precision?: 'day' | 'month' | 'quarter' | 'unknown';
  event_date?: string | null;
  needs_user_review?: boolean;
  review_prompt?: string;
  auto_handled?: boolean;
  auto_reason?: string;
  window: string;
  source: string;
  url: string;
  rationale: string;
  status: 'pending_review' | 'approved' | 'rejected';
  created_at: string;
  reviewed_at: string;
}

export interface L1FrontierGiantItem {
  id: string;
  name: string;
  ticker: string;
  status_tag: string;
  category: string;
  headline_metric: string;
  sub_metric: string;
  transmission_chain: string;
  double_count_note: string;
  asof: string;
}

export interface L1FrontierGiantsData {
  _meta: { asof_date: string; state: string; note: string };
  items: L1FrontierGiantItem[];
}

export interface CatalystProposalsData {
  _meta: { updated_at_bjt: string; note: string };
  proposals: CatalystProposalItem[];
}
export interface AlertPoolRule {
  label: string; enabled: boolean; tiers: TrackTier[]; min_amount_20d_yi: number;
  min_cap_yi: number; exclude_losses: boolean; min_score?: number;
  volume_boost_ratio?: number; max_bias_ma20_z?: number; require_rs_positive?: boolean;
  max_dd_hi52_pct?: number; max_stop_distance_pct?: number;
  catalyst_window_days?: number; min_sector_car_pct?: number;
  allowed_engines?: string[]; allowed_regimes?: string[]; min_tp_score?: number;
  block_crowded_s4?: boolean; max_sector_crowd_pct_for_s4?: number; max_shrink_5_20?: number;
}
export interface AlertRulesConfig {
  _meta: { version: string; updated_at: string; note: string };
  market_gate: { s0_ratio_defensive: number; s0_ratio_cautious: number; max_per_sector: number; max_total_new_alerts: number; cooldown_days: number; mode_source?: string; active_gross_cap?: number; cautious_gross_cap?: number; defensive_gross_cap?: number; max_corr_with_picked?: number; min_hold_days?: number };
  pools: Partial<Record<AlertPoolType, AlertPoolRule>>;
}

export interface QuantLabMetric { days: number; total_ret_pct: number; cagr_pct: number; vol_ann_pct: number; sharpe: number; max_dd_pct: number; calmar: number; excess_cagr_vs_csi300_pct: number; ir_vs_csi300: number; excess_cagr_vs_pool_pct: number; ir_vs_pool: number }
export interface QuantLabStrategy { execution?: { turnover_ann: number; missed_limit_buys: number; blocked_limit_sells: number; total_trades: number }; full: QuantLabMetric; train: QuantLabMetric; valid: QuantLabMetric; oos: QuantLabMetric; pre_freeze?: QuantLabMetric; post_freeze?: QuantLabMetric }
export interface QuantLabSurvivorshipControl {
  freeze_date: string;
  control_stocks_covered: number;
  control_trading_days: number;
  control_stock_days: number;
  methodology: string;
  verdict: string;
  Control_EW: Partial<Record<'full' | 'oos' | 'pre_freeze' | 'post_freeze', QuantLabMetric>>;
  V3_4_TrendPullback_On_Control?: never;
  ['V3.4_TrendPullback_On_Control']: { execution?: { turnover_ann: number; total_trades: number } } & Partial<Record<'full' | 'oos' | 'pre_freeze' | 'post_freeze', QuantLabMetric>>;
}
export interface QuantLabReport {
  _meta: { generated_at: string; stocks_covered: number; trading_days: number; stock_days: number; date_range: [string, string]; freeze_date?: string; splits: Record<string, [string, string, number]>; execution_assumptions: string; bias_disclosure: string };
  regime_audit: Record<'raw_0d' | 'confirmed_2d', { transitions_per_stock_year: number; states: Record<Regime, { share_pct: number; active_days: number; avg_fwd_5d_pct: number; avg_fwd_20d_pct: number; excess_vs_pool_20d_pct: number; win_rate_20d_pct: number }> }>;
  dual_engine_audit: { days: number; correlation_matrix: Record<'overseas' | 'domestic' | 'resource' | 'app', Record<'overseas' | 'domestic' | 'resource' | 'app', number>>; overseas_drawdown_stress_test: { n_episodes: number; avg_overseas_20d_pct: number; avg_domestic_20d_pct: number; avg_resource_20d_pct: number; domestic_outperform_rate_pct: number; resource_outperform_rate_pct: number; episodes_sample: Array<{ end_date: string; overseas_20d: number; domestic_20d: number; resource_20d: number; app_20d: number; domestic_minus_overseas: number; resource_minus_overseas: number }> } };
  backtest_strategies: Record<string, QuantLabStrategy>;
  survivorship_control?: QuantLabSurvivorshipControl | null;
  factor_ic_20d: Record<string, unknown>;
}
export interface DynamicUniverseMeta { version: string; asof_date: string; base_pool_count: number; challenger_count: number; demotion_count: number; warnings: string[] }
export interface DynamicBoardStat { board_name: string; bk: string; fetched: number; eligible: number; warning?: string }
export interface DynamicChallenger { code: string; name: string; last: number | null; chg_pct: number | null; cap_yi: number | null; amount_today_yi?: number | null; avg_amount_20d_yi: number | null; pe_ttm: number | null; board_name: string; c2c_sector_hint: string; engine: 'overseas' | 'domestic' | 'resource' | 'app' | string; regime: Regime | null; raw_regime?: Regime | null; ma20?: number | null; ma60?: number | null; bias_ma20_z: number | null; d60_pct: number | null; vol20_ann_pct: number | null; dd_hi52_pct: number | null; atr14_pct?: number | null; rs20_pct?: number | null; tp_score: number; reason: string }
export interface DynamicDemotion { code: string; name: string; engine: string; board: string; cap_yi: number | null; avg_amount_20d_yi: number | null; regime: Regime | null; dd_hi52_pct: number | null; reason: string }
export interface UniverseChangelogEvent { date: string; event: 'promoted_challenger' | 'demoted_watch' | string; code: string; name: string; engine: string; board: string; cap_yi: number | null; avg_amount_20d_yi: number | null; regime: Regime | null; reason: string }
export interface DynamicUniverseData { _meta: DynamicUniverseMeta; board_stats: DynamicBoardStat[]; challengers: DynamicChallenger[]; demotions: DynamicDemotion[]; recent_changelog: UniverseChangelogEvent[] }

export type CatalystStatusValue = 'upcoming' | 'overdue_review' | 'ongoing' | 'realized' | 'missed' | 'delayed';
export interface CatalystStatusItem {
  status: CatalystStatusValue; due_date: string | null; updated_at: string; note: string;
  date_precision?: 'day' | 'month' | 'quarter' | 'year' | 'ongoing';
  event_date?: string | null; source_url?: string | null;
}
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
export interface BoardQ4Update {
  asof: string;
  headline: string;
  points: string[];
  sources: string;
}
export interface L2Board {
  title: string;
  sub: string;
  meta: string[];
  kpis: BoardKpi[];
  mods: BoardMod[];
  footer: string;
  q4_update?: BoardQ4Update;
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
    q4_update_asof?: string;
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

export type AuditPeriod = 'full' | 'out_of_train' | 'oos' | 'post_freeze';
interface AuditSegment {
  n_trades: number;
  alpha_vs_same_exposure_pct: number;
  random_stock_mc: { percentile: number | null };
  random_timing_mc: { timing_percentile: number | null };
}
interface AuditMetrics {
  total_ret_pct: number;
  max_dd_pct: number;
  sharpe: number | null;
  win_rate_pct: number | null;
  trades: number;
}
type AuditPool = 'c2c' | 'peer';
export interface AuditTradeRecord {
  code: string;
  signal_date: string;
  entry_date: string;
  exit_date: string;
  entry_open: number;
  exit_open: number;
  net_return: number;
  hold_days: number;
}

export type SignalEfficacyAudit = Record<AuditPool, { stocks: number; trades?: AuditTradeRecord[] } & Record<AuditPeriod, AuditSegment>> & {
  sims: number;
  splits: Record<AuditPeriod, [string, string, number] | null>;
  u5_verdict: { passed: boolean; verdict_text: string };
  shadow_experiments: {
    status: 'shadow_only_not_for_production';
  } & Record<AuditPool, Record<AuditPeriod, { frozen: AuditMetrics; s1: AuditMetrics }>>;
};

// EXP-08 独立影子样本，不作为 LiveEquityRow 或生产候选池输入。
export interface PhysicalAiStock {
  code: string;
  name: string;
  subchain: string;
  asof_date: string;
  regime: Regime;
  last: number;
  chg_pct: number;
  ytd_pct: number | null;
  dd_hi52_pct: number | null;
  bias_ma20_z: number | null;
  shrink_5_20: number | null;
  avg_amount_20d_yi: number | null;
}

interface PhysicalAiSubchain {
  subchain: string;
  asof_date: string;
  count: number;
  active_count: number;
  avg_chg_pct: number;
  regime: Regime;
  regime_share_pct: Record<'S2' | 'S3' | 'S4', number>;
  s2_s3_s4_pct: number;
  crowd_pct: number | null;
}

interface PhysicalAiStress {
  windows: number;
  physical_ai_mean_pct: number | null;
  benchmark_mean_pct: number | null;
  hedge_spread_pct: number | null;
  positive_buffer_win_rate_pct: number | null;
}

interface PhysicalAiSimulation {
  real_mean_ret_pct: number | null;
  sim_mean_pct: number | null;
  sim_p95_pct: number | null;
}

type PhysicalAiMetrics = AuditMetrics & { vol_ann_pct: number };
interface PhysicalAiPeriod {
  frozen: PhysicalAiMetrics;
  s1: PhysicalAiMetrics;
  same_exposure_pool: Omit<PhysicalAiMetrics, 'trades' | 'win_rate_pct'>;
  alpha_vs_same_exposure_pct: number;
  random_stock_percentile: number | null;
  random_timing_percentile: number | null;
  random_stock_mc: PhysicalAiSimulation;
  random_timing_mc: PhysicalAiSimulation;
}

type PhysicalAiCorrelation = Record<'overseas' | 'domestic' | 'resource' | 'c2c_all', number | null>;

export interface PhysicalAiAuditData {
  _meta: {
    experiment: 'EXP-08';
    state: 'O';
    status: 'shadow_only_not_for_production';
    asof_date: string;
    freeze_date: string;
    stocks: number;
    c2c_stocks: number;
    methodology: string[];
  };
  segments: Record<AuditPeriod | 'train' | 'valid' | 'pre_freeze', [string, string, number] | null>;
  verdict: {
    u5_passed: boolean;
    hedge_value: 'positive_buffer' | 'neutral' | 'amplifies_drawdown';
    recommendation: 'observation_only' | 'candidate_for_v39_review';
    summary_zh: string;
  };
  correlation_and_hedge: {
    full: PhysicalAiCorrelation;
    out_of_train: PhysicalAiCorrelation;
    post_freeze: PhysicalAiCorrelation;
    stress_20d: Record<'overseas' | 'c2c_all', PhysicalAiStress>;
    beta_vs_c2c_all: number | null;
  };
  strategy_audit: Record<AuditPeriod, PhysicalAiPeriod> & {
    sims: number;
    seed: number;
    frozen_open_positions: number;
    s1_open_positions: number;
  };
  latest_snapshot: {
    asof_date: string;
    stocks: PhysicalAiStock[];
    subchains: PhysicalAiSubchain[];
  };
}

// EXP-09 与 EXP-08 共用行情、回测和压力窗口口径。
export type SemiEquipStock = PhysicalAiStock;
export interface SemiEquipEtf extends Omit<SemiEquipStock, 'subchain' | 'shrink_5_20'> {
  role: 'primary_benchmark' | 'secondary_benchmark';
}
export interface SemiEquipSubchain extends PhysicalAiSubchain {
  crowd_alert: boolean;
}
type EngineKey = 'overseas' | 'domestic' | 'semi_equip' | 'resource';
export interface EngineScissorItem extends Pick<SemiEquipSubchain,
  'asof_date' | 'regime' | 's2_s3_s4_pct' | 'avg_chg_pct' | 'crowd_pct' | 'crowd_alert'> {
  key: EngineKey;
  label: string;
  ret20_pct: number | null;
}

interface PolicyEvent {
  id: string;
  date: string;
  state: string;
  direction: 'tighten';
  title: string;
  scope: string;
  t0: string | null;
  windows: Partial<Record<`window_0_${number}`, {
    end_date: string;
    engines: Record<EngineKey, { ret_pct: number | null; benchmark_pct: number | null; car_pct: number | null }>;
  }>>;
}
interface PolicyCar {
  benchmark: string;
  n: number;
  mean_car_pct: number | null;
  t_stat: number | null;
  df: number | null;
  p_value: number | null;
  q: number | null;
  placebo_baseline_pct: number | null;
  net_shock_pct: number | null;
  placebo_p: number | null;
  significant_fdr_05: boolean;
}
export interface PolicyEventStudy {
  asof_date: string;
  events: PolicyEvent[];
  recent_events: PolicyEvent[];
  outside_coverage: PolicyEvent[];
  sample_warning: string;
  placebo_sims: number;
  seed: number;
  window_0_5: Record<EngineKey, PolicyCar>;
  window_0_20: Record<EngineKey, PolicyCar>;
}

export interface SemiEquipAuditData {
  _meta: Omit<PhysicalAiAuditData['_meta'], 'experiment' | 'c2c_stocks'> & {
    experiment: 'EXP-09';
    recommendation: 'observation_only';
    latest_date: string;
    etfs: number;
    subchains: number;
  };
  segments: PhysicalAiAuditData['segments'];
  correlation_and_hedge: Omit<PhysicalAiAuditData['correlation_and_hedge'], 'stress_20d'> & {
    stress_20d: Record<'overseas' | 'c2c_all', Omit<PhysicalAiStress, 'physical_ai_mean_pct'> & {
      semi_equip_mean_pct: number | null;
    }>;
  };
  strategy_audit: PhysicalAiAuditData['strategy_audit'];
  policy_event_study: PolicyEventStudy;
  engine_scissors: {
    asof_date: string;
    engines: EngineScissorItem[];
    leader_key: EngineKey | null;
    leader_label: string | null;
    upcoming_milestones: {
      id: string;
      title: string;
      base_date: string;
      target_date_approx: string;
      date_precision: 'approx';
      watch_engines: EngineKey[];
      days_remaining: number;
    }[];
    spread_b1_vs_a_20d: number | null;
    spread_b_vs_a_20d: number | null;
    spread_c_vs_a_20d: number | null;
    crowd_method: string;
    summary_zh: string;
  };
  latest_snapshot: { asof_date: string; stocks: SemiEquipStock[]; subchains: SemiEquipSubchain[]; etfs: SemiEquipEtf[] };
  verdict: PhysicalAiAuditData['verdict'] & { recommendation: 'observation_only'; event_any_fdr_passed: boolean };
}

export type BenchmarkStrategy = 'frozen_v38' | 'ma60_plain' | 'ma60_gated' | 'equal_weight';
interface BenchmarkMetrics extends AuditMetrics {
  max_dd_recovery_days: number | null;
  dd_recovered: boolean;
  trough_date: string;
  annual_turnover: number;
  total_cost_pct: number;
}
type BenchmarkPool = Record<AuditPeriod, Record<BenchmarkStrategy, BenchmarkMetrics>> & {
  stocks: number;
  curves: { dates: string[] } & Record<BenchmarkStrategy | 'kc50', number[]>;
  drawdowns: { dates: string[] } & Record<Exclude<BenchmarkStrategy, 'ma60_plain'>, number[]>;
  trade_distribution: {
    count: number;
    mean_pct: number | null;
    median_pct: number | null;
    std_pct: number | null;
    win_rate_pct: number | null;
    avg_win_pct: number | null;
    avg_loss_pct: number | null;
    avg_hold_days: number | null;
    median_hold_days: number | null;
    buckets: { label: string; count: number; positive: boolean }[];
  };
};
export type SimpleBenchmarkAuditData = Record<AuditPool, BenchmarkPool> & {
  status: string;
  execution: string;
  buy_cost: number;
  sell_cost: number;
  freeze_date: string;
  live_signal_count?: number;
  methodology: string;
  splits: Record<AuditPeriod, [string, string, number]>;
  verdict: { summary_zh: string } & Record<AuditPool, Record<'out_of_train' | 'post_freeze', {
    dd_diff_pp: number; ret_diff_pp: number;
  }>>;
};
