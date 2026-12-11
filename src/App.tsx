import { useCallback, useEffect, useState } from 'react';
import { AlertCircle, Loader2 } from 'lucide-react';
import { CommandHeader } from './components/layout/CommandHeader';
import { ConductionAxis } from './components/layout/ConductionAxis';
import { DeltaTickerBar } from './components/layout/DeltaTickerBar';
import { DetailDrawer } from './components/layout/DetailDrawer';
import { Hero } from './components/layout/Hero';
import { GovernanceSection } from './components/sections/GovernanceSection';
import {
  CalendarPlaceholder,
  ChainPlaceholder,
  L2Placeholder,
  L3Placeholder,
} from './components/sections/M3Placeholders';
import { L1CapexSection } from './components/sections/L1CapexSection';
import { MacroTrendSection } from './components/sections/MacroTrendSection';
import { OverviewSection } from './components/sections/OverviewSection';
import { useSnapshotData } from './hooks/useSnapshotData';
import { useTheme } from './hooks/useTheme';
import type { DrawerPayload } from './types/c2c';

export default function App() {
  const state = useSnapshotData();
  const { theme, toggleTheme } = useTheme();
  const [drawer, setDrawer] = useState<DrawerPayload | null>(null);

  const onOpen = useCallback((p: DrawerPayload) => setDrawer(p), []);
  const onClose = useCallback(() => setDrawer(null), []);
  const gotoGovernance = useCallback(() => {
    document.getElementById('sec-governance')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, []);
  const onSearch = useCallback(() => {
    document.getElementById('sec-overview')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    window.setTimeout(() => document.getElementById('overview-search')?.focus(), 350);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        onSearch();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onSearch]);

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
        onSearch={onSearch}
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
          <Hero
            snapshot={activeSnapshot}
            indexItem={activeIndexItem}
            ledger={data.ledger}
            boards={data.boards}
            compareMode={state.compareMode}
            diff={diff}
          />

          <OverviewSection
            snapshot={activeSnapshot}
            indexItem={activeIndexItem}
            diff={diff}
            theme={theme}
            onOpen={onOpen}
          />

          <ChainPlaceholder ledger={data.ledger} onOpen={onOpen} />
          <L1CapexSection
            ledger={data.ledger}
            theme={theme}
            onOpen={onOpen}
          />
          <L2Placeholder boards={data.boards} snapshot={activeSnapshot} />
          <L3Placeholder snapshot={activeSnapshot} ledger={data.ledger} />
          <CalendarPlaceholder boards={data.boards} onOpen={onOpen} />

          <MacroTrendSection
            trend={data.trend}
            annual={data.annual}
            thermo={data.thermo}
            warnings={data.meta.warnings}
            snapshot={activeSnapshot}
            theme={theme}
            onOpen={onOpen}
          />

          <GovernanceSection meta={data.meta} ledger={data.ledger} />

          <footer className="border-t border-line py-5 text-center text-[10px] leading-relaxed text-ink-3">
            C2C 传导台 2.0（方案 B）· 数据直读 public/data/ 真实抽取 JSON · [C]/[S]/[L]/[—] 四态隔离 ·
            研究监测口径与行情整理，不构成投资建议。
          </footer>
        </main>
      </div>

      <DetailDrawer
        payload={drawer}
        onClose={onClose}
        onOpen={onOpen}
        indexItem={activeIndexItem}
        boards={data.boards}
      />
    </div>
  );
}
