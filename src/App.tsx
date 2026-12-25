import { TERMINAL_VERSION_LABEL } from './utils/version';
import { useCallback, useEffect, useLayoutEffect, useState } from 'react';
import { AlertCircle, Loader2 } from 'lucide-react';
import { CommandHeader } from './components/layout/CommandHeader';
import { CommandPalette } from './components/layout/CommandPalette';
import { DeferredSection } from './components/layout/DeferredSection';
import { ConductionAxis, radarSections } from './components/layout/ConductionAxis';
import { MobileWorkspaceDock } from './components/layout/MobileWorkspaceDock';
import { pendingCatalystProposals } from './utils/intel';
import { workspaceTabs } from './utils/workspace';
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
import { ActionDeskWorkspace } from './components/sections/ActionDeskWorkspace';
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
import type { DrawerPayload, LiveEquityRow, SearchResult, SearchPreset, WorkspaceId } from './types/c2c';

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
  const [accountProfile, setAccountProfile] = useState(loadAccountProfile);
  const [workspace, setWorkspace] = useState(() => parseUrlState().ws);
  const [tabs, setTabs] = useState<Partial<Record<WorkspaceId, DecisionTab>>>({});
  const state = useSnapshotData(workspace === 'lab' && tabs.lab === 6);
  const [destination, setDestination] = useState<{ id?: string } | null>(null);
  const { theme, toggleTheme } = useTheme();
  const [drawer, setDrawer] = useState<DrawerPayload | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [l2Active, setL2Active] = useState<string | null>(null);
  const [l3Active, setL3Active] = useState<string | null>(null);
  const [initialized, setInitialized] = useState(false);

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
  const visit = useCallback((ws: WorkspaceId, id?: string) => {
    setWorkspace(ws);
    setDestination({ id });
  }, []);

  useLayoutEffect(() => {
    if (!destination) return;
    if (destination.id) {
      const target = document.getElementById(destination.id) ?? document.getElementById('sec-decision');
      target?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } else {
      window.scrollTo({ top: 0, behavior: 'instant' });
    }
  }, [destination]);

  const gotoGovernance = useCallback(() => visit('lab', 'sec-governance'), [visit]);

  const navigateTo = useCallback((where: 'l2' | 'l3', target: string) => {
    if (where === 'l2') setL2Active(target || null);
    else setL3Active(target || null);
    visit('radar', `sec-${where}`);
  }, [visit]);

  /** 首次数据就绪时从 URL 还原视图 */
  useEffect(() => {
    if (!state.data || !state.activeSnapshot || initialized) return;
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
    setInitialized(true);
  }, [initialized, state.data, state.activeSnapshot, state.setSelectedDate, state.setCompareMode]);

  /** 视图状态写入 URL Hash，支持刷新与分享（默认最新日期不锁死在 URL，确保日更后自动落到最新日） */
  useEffect(() => {
    if (!initialized) return;
    const latestDate = state.data?.index.latest;
    syncUrlState({
      ws: workspace,
      date: state.selectedDate && state.selectedDate !== latestDate ? state.selectedDate : undefined,
      cmp: compareToUrl(state.compareMode),
      l2: l2Active ?? undefined,
      l3: l3Active ?? undefined,
      code: drawer?.kind === 'equity' ? drawer.row.code : undefined,
    });
  }, [initialized, workspace, state.data?.index.latest, state.selectedDate, state.compareMode, l2Active, l3Active, drawer]);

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
    if (r.action === 'l2' || r.action === 'l3') navigateTo(r.action, r.target ?? '');
    else if (r.action === 'metal') navigateTo('l2', '上游小金属');
    else if (r.action === 'chain') visit('radar', 'sec-chain');
    else if (r.kind === 'equity') visit('explorer', 'sec-overview');
  }, [navigateTo, visit]);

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

  // 跳转时同步挂载目标及前序区块，避免滚动途中骨架展开导致锚点偏移。
  const targetIndex = radarSections.findIndex(section => section.id === destination?.id);
  const eager = (id: string) => radarSections.findIndex(section => section.id === id) <= targetIndex;
  const navigation = {
    workspace,
    onWorkspace: visit,
    newAlertCount: data.alertsLatest?.new_alerts.length,
    pendingReviewCount: pendingCatalystProposals(data.catalystProposals?.proposals ?? []).length,
  };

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
        {...navigation}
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

      <main className="mx-auto min-w-0 max-w-[1600px] px-3 pb-20 pt-5 md:px-5 md:pb-6">
        {workspace === 'action' && (
          <ActionDeskWorkspace
            snapshot={activeSnapshot}
            rules={data.alertRules}
            semiEquipAudit={data.semiEquipAudit}
            onOpen={onOpen}
            onRadar={() => visit('radar', 'sec-decision')}
            onCalendar={() => visit('radar', 'sec-calendar')}
            alerts={data.alertsLatest}
            intelLatest={data.intelLatest}
            catalystProposals={data.catalystProposals}
            catalystStatus={data.catalystStatus}
            accountProfile={accountProfile}
            onChange={profile => {
              setAccountProfile(profile);
              return saveAccountProfile(profile);
            }}
            onReview={() => visit('action', 'sec-review')}
          />
        )}
        {workspace === 'radar' && <>
          <ConductionAxis ready onJump={id => visit('radar', id)} />
          <Hero
            snapshot={activeSnapshot}
            indexItem={activeIndexItem}
            ledger={data.ledger}
            boards={data.boards}
            compareMode={state.compareMode}
            diff={diff}
          />
        </>}

        {workspace !== 'action' && <DecisionDeskSection
          allowedTabs={workspaceTabs[workspace]}
          tab={tabs[workspace] ?? workspaceTabs[workspace][0]}
          setTab={tab => setTabs(prev => ({ ...prev, [workspace]: tab }))}
          accountProfile={accountProfile}
          snapshot={activeSnapshot}
          stockTags={data.stockTags}
          backtestSummary={data.backtestSummary}
          alertsLatest={data.alertsLatest}
          alertRules={data.alertRules}
          quantLab={data.quantLab}
          signalAudit={data.signalAudit}
          simpleAudit={state.simpleAudit}
          liveSignalCount={state.simpleAudit?.live_signal_count}
          dynamicUniverse={data.dynamicUniverse}
          physicalAiAudit={data.physicalAiAudit}
          semiEquipAudit={data.semiEquipAudit}
          intelLatest={data.intelLatest}
          catalystProposals={data.catalystProposals}
          theme={theme}
          onOpen={onOpen}
          onNavigate={navigateTo}
        />}

        {workspace === 'explorer' && (
          <OverviewSection
            snapshot={activeSnapshot}
            indexItem={activeIndexItem}
            annual={data.annual}
            diff={diff}
            theme={theme}
            onOpen={onOpen}
          />
        )}

        {workspace === 'radar' && <>
          <DeferredSection id="sec-chain" eager={eager('sec-chain')}>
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

          <DeferredSection id="sec-l2" eager={eager('sec-l2')}>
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

          <DeferredSection id="sec-l3" eager={eager('sec-l3')}>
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

          <DeferredSection id="sec-calendar" eager={eager('sec-calendar')}>
            <CatalystCalendar
              boards={data.boards}
              catalystStatus={data.catalystStatus}
              asofDate={activeSnapshot._meta.asof_date}
              onOpen={onOpen}
              onNavigate={(sector) => navigateTo('l2', sector)}
            />
          </DeferredSection>

          <DeferredSection id="sec-macro" eager={eager('sec-macro')}>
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
        </>}

        {workspace === 'lab' && (
          <DeferredSection id="sec-governance" eager={destination?.id === 'sec-governance'}>
            <GovernanceSection meta={data.meta} ledger={data.ledger} eventStudy={data.eventStudy} />
          </DeferredSection>
        )}

        <footer className="border-t border-line py-5 text-center text-[10px] leading-relaxed text-ink-3">
          C2C 传导台 {TERMINAL_VERSION_LABEL} · 数据来自本地快照 · [C]/[S]/[L]/[—] 四态隔离 ·
          研究监测口径与行情整理，不构成投资建议。
        </footer>
      </main>

      <MobileWorkspaceDock {...navigation} />

      <DetailDrawer
        payload={resolvedDrawer}
        onClose={onClose}
        onOpen={onOpen}
        indexItem={activeIndexItem}
        boards={data.boards}
        stockTags={data.stockTags}
        onNavigate={navigateTo}
        onCalendar={() => visit('radar', 'sec-calendar')}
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
