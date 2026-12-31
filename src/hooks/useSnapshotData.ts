import { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  BoardsData,
  BacktestSummary,
  CatalystStatusMap,
  CompareMode,
  DeltaLatest,
  EventStudyCarData,
  LedgerVerified,
  L2VisualsData,
  MetaContract,
  SnapshotData,
  SnapshotIndex,
  SnapshotIndexItem,
  StockTags,
  ThermoItem,
  Trend12mData,
  UpstreamAnnual,
  AlertsLatestData,
  AlertRulesConfig,
  QuantLabReport,
  SignalEfficacyAudit, SimpleBenchmarkAuditData,
  DynamicUniverseData,
  PhysicalAiAuditData, SemiEquipAuditData,
  IntelLatestData,
  CatalystProposalsData,
  L1FrontierGiantsData,
} from '../types/c2c';
import { allRows, computeDiff, type DiffResult } from '../utils/diff';

const DATA_BASE = `${import.meta.env.BASE_URL}data`;

async function getJson<T>(path: string): Promise<T> {
  const embedded = window.__C2C_EMBEDDED_DATA__;
  if (embedded && Object.prototype.hasOwnProperty.call(embedded, path)) {
    return embedded[path] as T;
  }
  const res = await fetch(`${DATA_BASE}/${path}`, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`加载 ${path} 失败：HTTP ${res.status}`);
  return (await res.json()) as T;
}

export async function getOptionalJson<T>(path: string): Promise<T | null> {
  try { return await getJson<T>(path); } catch { return null; }
}

export interface LoadedData {
  index: SnapshotIndex;
  snapshots: Record<string, SnapshotData>;
  delta: DeltaLatest;
  meta: MetaContract;
  ledger: LedgerVerified;
  boards: BoardsData;
  trend: Trend12mData;
  thermo: ThermoItem[];
  annual: UpstreamAnnual;
  stockTags: StockTags;
  backtestSummary: BacktestSummary | null;
  catalystStatus: CatalystStatusMap | null;
  eventStudy: EventStudyCarData | null;
  alertsLatest: AlertsLatestData | null;
  alertRules: AlertRulesConfig | null;
  l2Visuals: L2VisualsData | null;
  quantLab: QuantLabReport | null;
  signalAudit: SignalEfficacyAudit | null;
  dynamicUniverse: DynamicUniverseData | null;
  physicalAiAudit: PhysicalAiAuditData | null;
  semiEquipAudit: SemiEquipAuditData | null;
  intelLatest: IntelLatestData | null;
  catalystProposals: CatalystProposalsData | null;
  l1Frontier: L1FrontierGiantsData | null;
}

export interface SnapshotDataState {
  simpleAudit: SimpleBenchmarkAuditData | null;
  loading: boolean;
  error: string | null;
  data: LoadedData | null;
  selectedDate: string;
  setSelectedDate: (date: string) => void;
  compareMode: CompareMode;
  setCompareMode: (mode: CompareMode) => void;
  activeSnapshot: SnapshotData | null;
  activeIndexItem: SnapshotIndexItem | null;
  baseSnapshot: SnapshotData | null;
  diff: DiffResult;
  reload: () => void;
}

/** 一次性加载 public/data/ 下全部真实 JSON，并管理时光机选中态与 Diff */
export function useSnapshotData(showEvidence = false): SnapshotDataState {
  const [data, setData] = useState<LoadedData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedDate, setSelectedDate] = useState('');
  const [compareMode, setCompareMode] = useState<CompareMode>({ kind: 'none' });
  const [reloadKey, setReloadKey] = useState(0);
  const [simpleAudit, setSimpleAudit] = useState<SimpleBenchmarkAuditData | null>(null);

  useEffect(() => {
    if (!showEvidence) return;
    let alive = true;
    Promise.all([
      getOptionalJson<SimpleBenchmarkAuditData>('static/simple_benchmark_audit.json'),
      getOptionalJson<QuantLabReport>('static/quant_lab_report.json'),
      getOptionalJson<SignalEfficacyAudit>('static/signal_efficacy_audit.json'),
      getOptionalJson<PhysicalAiAuditData>('static/physical_ai_audit.json'),
    ]).then(([audit, quantLab, signalAudit, physicalAiAudit]) => {
      if (!alive) return;
      setSimpleAudit(audit);
      setData((prev) => (prev ? { ...prev, quantLab, signalAudit, physicalAiAudit } : prev));
    });
    return () => { alive = false; };
  }, [showEvidence, reloadKey]);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);

    (async () => {
      try {
        const [index, delta, meta, ledger, boards, trend, thermo, annual, stockTags, backtestSummary, catalystStatus, eventStudy, alertsLatest, alertRules, l2Visuals, dynamicUniverse, semiEquipAudit, intelLatest, catalystProposals, l1Frontier] = await Promise.all([
          getJson<SnapshotIndex>('snapshots/index.json'),
          getJson<DeltaLatest>('snapshots/delta_latest.json'),
          getJson<MetaContract>('static/meta_contract.json'),
          getJson<LedgerVerified>('static/ledger_verified.json'),
          getJson<BoardsData>('static/ref_boards.json'),
          getJson<Trend12mData>('static/trend_12m.json'),
          getJson<ThermoItem[]>('static/sector_thermo.json'),
          getJson<UpstreamAnnual>('static/upstream_annual.json'),
          getJson<StockTags>('static/stock_tags.json'),
          getOptionalJson<BacktestSummary>('signals/backtest_summary.json'),
          getOptionalJson<CatalystStatusMap>('static/catalyst_status.json'),
          getOptionalJson<EventStudyCarData>('static/event_study_car.json'),
          getOptionalJson<AlertsLatestData>('signals/alerts_latest.json'),
          getOptionalJson<AlertRulesConfig>('static/alert_rules.json'),
          getOptionalJson<L2VisualsData>('static/l2_visuals.json'),
          getOptionalJson<DynamicUniverseData>('static/dynamic_universe.json'),
          getOptionalJson<SemiEquipAuditData>('static/semi_equip_audit.json'),
          getOptionalJson<IntelLatestData>('signals/intel_latest.json'),
          getOptionalJson<CatalystProposalsData>('signals/catalyst_proposals.json'),
          getOptionalJson<L1FrontierGiantsData>('static/l1_frontier_giants.json'),
        ]);

        // 首屏仅加载最新 1 份快照，历史快照在切换时光机或对比基期时按需拉取并缓存。
        const latestItem = index.snapshots.find((item) => item.date === index.latest) ?? index.snapshots[index.snapshots.length - 1];
        const snapshotMap: Record<string, SnapshotData> = {};
        if (latestItem) {
          snapshotMap[latestItem.date] = await getJson<SnapshotData>(`snapshots/${latestItem.file}`);
        }

        if (!alive) return;
        setData({ index, snapshots: snapshotMap, delta, meta, ledger, boards, trend, thermo, annual, stockTags, backtestSummary, catalystStatus, eventStudy, alertsLatest, alertRules, l2Visuals, quantLab: null, signalAudit: null, dynamicUniverse, physicalAiAudit: null, semiEquipAudit, intelLatest, catalystProposals, l1Frontier });
        setSelectedDate(latestItem?.date ?? index.latest);
      } catch (e) {
        if (alive) setError(e instanceof Error ? e.message : '数据加载失败');
      } finally {
        if (alive) setLoading(false);
      }
    })();

    return () => {
      alive = false;
    };
  }, [reloadKey]);

  // 时光机切日或对比历史快照时，按需拉取缺失日期并缓存到内存，避免首屏线性膨胀。
  useEffect(() => {
    if (!data) return;
    const neededDates = [selectedDate, compareMode.kind === 'snapshot' ? compareMode.baseDate : '']
      .filter((d): d is string => Boolean(d) && !data.snapshots[d]);
    if (!neededDates.length) return;
    let alive = true;
    const targets = neededDates
      .map((date) => data.index.snapshots.find((item) => item.date === date))
      .filter((item): item is SnapshotIndexItem => Boolean(item));
    if (!targets.length) return;
    Promise.all(targets.map((item) => getOptionalJson<SnapshotData>(`snapshots/${item.file}`)))
      .then((loaded) => {
        if (!alive) return;
        setData((prev) => {
          if (!prev) return prev;
          const next = { ...prev.snapshots };
          let changed = false;
          targets.forEach((item, i) => {
            if (loaded[i] && !next[item.date]) {
              next[item.date] = loaded[i]!;
              changed = true;
            }
          });
          return changed ? { ...prev, snapshots: next } : prev;
        });
      });
    return () => { alive = false; };
  }, [data, selectedDate, compareMode]);

  const activeSnapshot = data ? (data.snapshots[selectedDate] ?? data.snapshots[data.index.latest] ?? null) : null;
  const activeIndexItem =
    data?.index.snapshots.find((s) => s.date === selectedDate) ?? null;
  const baseSnapshot =
    data && compareMode.kind === 'snapshot'
      ? data.snapshots[compareMode.baseDate] ?? null
      : null;

  const diff = useMemo(
    () =>
      computeDiff(
        allRows(activeSnapshot),
        compareMode,
        allRows(baseSnapshot),
        compareMode.kind === 'snapshot' ? compareMode.baseDate : '',
      ),
    [activeSnapshot, baseSnapshot, compareMode],
  );

  const reload = useCallback(() => setReloadKey((k) => k + 1), []);

  return {
    simpleAudit,
    loading,
    error,
    data,
    selectedDate,
    setSelectedDate,
    compareMode,
    setCompareMode,
    activeSnapshot,
    activeIndexItem,
    baseSnapshot,
    diff,
    reload,
  };
}
