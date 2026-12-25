import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertCircle, Loader2 } from 'lucide-react';
import { CommandHeader } from './components/layout/CommandHeader';
import { CommandPalette } from './components/layout/CommandPalette';
import { ConductionAxis } from './components/layout/ConductionAxis';
import { DeferredSection } from './components/layout/DeferredSection';
import { DeltaTickerBar } from './components/layout/DeltaTickerBar';
import { DetailDrawer } from './components/layout/DetailDrawer';
import { Hero } from './components/layout/Hero';
import { CatalystCalendar } from './components/sections/CatalystCalendar';
import { ChainSection } from './components/sections/ChainSection';
import { GovernanceSection } from './components/sections/GovernanceSection';
import { L1CapexSection } from './components/sections/L1CapexSection';
import { L2BoardsSection } from './components/sections/L2BoardsSection';
import { L3AppsSection } from './components/sections/L3AppsSection';
import { MacroTrendSection } from './components/sections/MacroTrendSection';
import { OverviewSection } from './components/sections/OverviewSection';
import { TodayActionBanner } from './components/sections/TodayActionBanner';
import { loadAccountProfile, saveAccountProfile } from './utils/personalAccount';
import { DecisionDeskSection, type DecisionTab } from './components/sections/DecisionDeskSection';
import { useGlobalSearch } from './hooks/useGlobalSearch';
import { useSnapshotData } from './hooks/useSnapshotData';
import { useTheme } from './hooks/useTheme';
import {
  compareToUrl,
  parseUrlState,
  syncUrlState,
  urlToCompare,
} from './hooks/useUrlState';
import type { DrawerPayload, LiveEquityRow, SearchResult, SearchPreset } from './types/c2c';

function allRows(snapshotRows: {
  indices: LiveEquityRow[]; etf_proxy: LiveEquityRow[]; etfs: LiveEquityRow[]; stocks: LiveEquityRow[];
  l3: { stocks: LiveEquityRow[]; etfs: LiveEquityRow[] };
  metal: { stocks: LiveEquityRow[]; etfs: LiveEquityRow[] };
} | null): LiveEquityRow[] {
  if (!snapshotRows) return [];
  return [
    ...snapshotRows.indices, ...snapshotRows.etf_proxy, ...snapshotRows.etfs, ...snapshotRows.stocks,
    ...snapshotRows.l3.stocks, ...snapshotRows.l3.etfs, ...snapshotRows.metal.stocks, ...snapshotRows.metal.etfs,
  ];
}

export default function App() {
  const state = useSnapshotData();
  const [accountProfile, setAccountProfile] = useState(loadAccountProfile);
  const [decisionTab, setDecisionTab] = useState<DecisionTab>(1);
  const { theme, toggleTheme } = useTheme();
  const [drawer, setDrawer] = useState<DrawerPayload | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [l2Active, setL2Active] = useState<string | null>(null);
  const [l3Active, setL3Active] = useState<string | null>(null);
  const initialized = useRef(false);

  const searchApi = useGlobalSearch({
    snapshot: state.activeSnapshot,
    ledger: state.data?.ledger ?? null,
    boards: state.data?.boards ?? null,
  });
  const runSearch = useCallback(
    (q: string, preset: SearchPreset | null) => searchApi.search(q, preset),
    [searchApi],
  );

  const onOpen = useCallback((p: DrawerPayload) => setDrawer(p), []);
  const onClose = useCallback(() => setDrawer(null), []);
  const gotoGovernance = useCallback(() => {
    document.getElementById('sec-governance')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, []);

  const navigateTo = useCallback((where: 'l2' | 'l3', target: string) => {
    if (where === 'l2') setL2Active(target || null);
    else setL3Active(target || null);
    window.setTimeout(() => {
      document.getElementById(where === 'l2' ? 'sec-l2' : 'sec-l3')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 60);
  }, []);

  /** 首次数据就绪时从 URL 还原视图 */
  useEffect(() => {
    if (!state.data || !state.activeSnapshot || initialized.current) return;
    const url = parseUrlState();
    if (url.date && state.data.snapshots[url.date]) state.setSelectedDate(url.date);
    if (url.cmp) state.setCompareMode(urlToCompare(url.cmp));
    const l2Keys = Object.keys(state.data.ledger.l2_verified_by_sector);
    if (url.l2 && l2Keys.includes(url.l2)) setL2Active(url.l2);
    const l3Names = state.activeSnapshot.l3.apps.map((a) => a.name);
    if (url.l3 && l3Names.includes(url.l3)) setL3Active(url.l3);
    if (url.code) {
      const row = allRows(state.activeSnapshot).find((r) => r.code === url.code);
      if (row) setDrawer({ kind: 'equity', row });
    }
    initialized.current = true;
  }, [state.data, state.activeSnapshot, state.setSelectedDate, state.setCompareMode]);

  /** 视图状态写入 URL Hash，支持刷新与分享（默认最新日期不锁死在 URL，确保日更后自动落到最新日） */
  useEffect(() => {
    if (!initialized.current) return;
    const latestDate = state.data?.index.latest;
    syncUrlState({
      date: state.selectedDate && state.selectedDate !== latestDate ? state.selectedDate : undefined,
      cmp: compareToUrl(state.compareMode),
      l2: l2Active ?? undefined,
      l3: l3Active ?? undefined,
      code: drawer?.kind === 'equity' ? drawer.row.code : undefined,
    });
  }, [state.data?.index.latest, state.selectedDate, state.compareMode, l2Active, l3Active, drawer]);

  /** Cmd+K / Ctrl+K 全局闪电检索 */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const onPick = useCallback((r: SearchResult) => {
    setDrawer(r.payload);
    setPaletteOpen(false);
    if (r.action === 'l2' && r.target) navigateTo('l2', r.target);
    if (r.action === 'l3' && r.target) navigateTo('l3', r.target);
    if (r.action === 'metal' && r.target) navigateTo('l2', '上游小金属');
    if (r.action === 'chain') {
      document.getElementById('sec-chain')?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [navigateTo]);

  if (state.loading) {
    return (
      <div className="flex min-h-screen items-center justify-center gap-2 text-[12px] text-ink-2">
        <Loader2 size={16} className="animate-spin text-accent" /> 正在加载真实种子数据…
      </div>
    );
  }

  if (state.error || !state.data || !state.activeSnapshot) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 px-6 text-center">
        <AlertCircle size={22} className="text-up" />
        <div className="text-[13px] font-semibold">数据加载失败</div>
        <div className="text-[11px] text-ink-2">{state.error ?? '未找到有效快照'}</div>
        <button type="button" className="chip" onClick={state.reload}>重新加载</button>
      </div>
    );
  }

  const { data, diff, activeSnapshot, activeIndexItem } = state;

  // 时光机切换日期时，已打开的标的抽屉实时同步为当前快照的新行情行
  const resolvedDrawer: DrawerPayload | null =
    drawer?.kind === 'equity'
      ? {
          ...drawer,
          row: allRows(activeSnapshot).find((r) => r.code === drawer.row.code) ?? drawer.row,
        }
      : drawer;

  return (
    <div className="min-h-screen bg-bg text-ink">
      <CommandHeader
        theme={theme}
        onToggleTheme={toggleTheme}
        index={data.index}
        selectedDate={state.selectedDate}
        onSelectDate={state.setSelectedDate}
        compareMode={state.compareMode}
        onCompareMode={state.setCompareMode}
        warningsCount={data.meta.warnings.length}
        onGotoGovernance={gotoGovernance}
        onSearch={() => setPaletteOpen(true)}
      />

      <DeltaTickerBar
        delta={data.delta}
        activeSnapshot={activeSnapshot}
        compareMode={state.compareMode}
        diff={diff}
        onOpen={onOpen}
      />

      <div className="mx-auto flex max-w-[1600px] flex-wrap">
        <ConductionAxis ready />
        <main className="min-w-0 flex-1 px-3 py-5 md:px-5">
          <TodayActionBanner
            alerts={data.alertsLatest}
            intelLatest={data.intelLatest}
            catalystProposals={data.catalystProposals}
            catalystStatus={data.catalystStatus}
            accountProfile={accountProfile}
            onChange={profile => {
              setAccountProfile(profile);
              return saveAccountProfile(profile);
            }}
            onReview={() => {
              setDecisionTab(5);
              document.getElementById('sec-decision')?.scrollIntoView({ behavior: 'smooth' });
            }}
          />
          <Hero
            snapshot={activeSnapshot}
            indexItem={activeIndexItem}
            ledger={data.ledger}
            boards={data.boards}
            compareMode={state.compareMode}
            diff={diff}
          />

          <DecisionDeskSection
            tab={decisionTab}
            setTab={setDecisionTab}
            accountProfile={accountProfile}
            snapshot={activeSnapshot}
            stockTags={data.stockTags}
            backtestSummary={data.backtestSummary}
            alertsLatest={data.alertsLatest}
            alertRules={data.alertRules}
            quantLab={data.quantLab}
            signalAudit={data.signalAudit}
            dynamicUniverse={data.dynamicUniverse}
            physicalAiAudit={data.physicalAiAudit}
            semiEquipAudit={data.semiEquipAudit}
            intelLatest={data.intelLatest}
            catalystProposals={data.catalystProposals}
            theme={theme}
            onOpen={onOpen}
            onNavigate={navigateTo}
          />

          <OverviewSection
            snapshot={activeSnapshot}
            indexItem={activeIndexItem}
            annual={data.annual}
            diff={diff}
            theme={theme}
            onOpen={onOpen}
          />

          <DeferredSection id="sec-chain">
            <ChainSection
              ledger={data.ledger}
              snapshot={activeSnapshot}
              theme={theme}
              onOpen={onOpen}
              onNavigate={navigateTo}
              eventStudy={data.eventStudy}
            />
          </DeferredSection>

          <L1CapexSection ledger={data.ledger} theme={theme} onOpen={onOpen} />

          <DeferredSection id="sec-l2">
            <L2BoardsSection
              boards={data.boards}
              ledger={data.ledger}
              snapshot={activeSnapshot}
              l2Visuals={data.l2Visuals}
              diff={diff}
              active={l2Active}
              onChange={setL2Active}
              onOpen={onOpen}
              theme={theme}
              catalystStatus={data.catalystStatus}
            />
          </DeferredSection>

          <DeferredSection id="sec-l3">
            <L3AppsSection
              snapshot={activeSnapshot}
              ledger={data.ledger}
              diff={diff}
              active={l3Active}
              onChange={setL3Active}
              onOpen={onOpen}
              theme={theme}
            />
          </DeferredSection>

          <DeferredSection id="sec-calendar">
            <CatalystCalendar
              boards={data.boards}
              catalystStatus={data.catalystStatus}
              asofDate={activeSnapshot._meta.asof_date}
              onOpen={onOpen}
              onNavigate={(sector) => navigateTo('l2', sector)}
            />
          </DeferredSection>

          <DeferredSection id="sec-macro">
            <MacroTrendSection
              trend={data.trend}
              annual={data.annual}
              thermo={data.thermo}
              warnings={data.meta.warnings}
              snapshot={activeSnapshot}
              theme={theme}
              onOpen={onOpen}
            />
          </DeferredSection>

          <DeferredSection id="sec-governance">
            <GovernanceSection meta={data.meta} ledger={data.ledger} eventStudy={data.eventStudy} />
          </DeferredSection>

          <footer className="border-t border-line py-5 text-center text-[10px] leading-relaxed text-ink-3">
            C2C 传导台 3.6 · 金工择时与动态池 · 数据直读 public/data/ 真实抽取 JSON · [C]/[S]/[L]/[—] 四态隔离 ·
            研究监测口径与行情整理，不构成投资建议。
          </footer>
        </main>
      </div>

      <DetailDrawer
        payload={resolvedDrawer}
        onClose={onClose}
        onOpen={onOpen}
        indexItem={activeIndexItem}
        boards={data.boards}
        stockTags={data.stockTags}
        onNavigate={navigateTo}
      />

      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        search={runSearch}
        onPick={onPick}
      />
    </div>
  );
}
