import { TERMINAL_VERSION_LABEL } from '../../utils/version';
import { GitCompareArrows, Moon, Search, ShieldAlert, Sun } from 'lucide-react';
import { BrandLogo } from '../common/BrandLogo';
import type { CompareMode, SnapshotIndex } from '../../types/c2c';
import { shortDate } from '../../utils/format';
import type { ThemeName } from '../../hooks/useTheme';
import { WorkspaceButtons, type WorkspaceNavProps } from './MobileWorkspaceDock';

interface Props extends WorkspaceNavProps {
  theme: ThemeName;
  onToggleTheme: () => void;
  index: SnapshotIndex | null;
  selectedDate: string;
  onSelectDate: (date: string) => void;
  compareMode: CompareMode;
  onCompareMode: (mode: CompareMode) => void;
  warningsCount: number;
  onGotoGovernance: () => void;
  onSearch: () => void;
}

export function CommandHeader({
  theme,
  onToggleTheme,
  index,
  selectedDate,
  onSelectDate,
  compareMode,
  onCompareMode,
  warningsCount,
  onGotoGovernance,
  onSearch,
  ...navigation
}: Props) {
  const active = index?.snapshots.find((s) => s.date === selectedDate) ?? null;
  const dates = index?.snapshots.map((s) => s.date) ?? [];
  const enableCompare = compareMode.kind !== 'none';
  const baseDate = compareMode.kind === 'snapshot' ? compareMode.baseDate : '';

  return (
    <div className="sticky top-0 z-40 border-b border-line terminal-glass">
      <div className="mx-auto flex h-14 max-w-[1600px] items-center gap-1.5 px-2 sm:gap-3 md:px-5">
        <div className="flex shrink-0 items-center gap-2">
          <BrandLogo className="h-7 w-7 shrink-0 rounded-md shadow-sm" />
          <span className="serif hidden [@media(min-width:360px)]:inline text-[15px] font-bold tracking-tight md:text-[16px]">
            <span className="hidden sm:inline">C2C 传导台</span>
            <span className="sm:hidden">C2C</span>
          </span>
          <span className="hidden text-[10px] font-semibold text-accent lg:inline">{TERMINAL_VERSION_LABEL}</span>
        </div>

        <button
          type="button"
          onClick={onSearch}
          className="flex h-8 min-w-8 flex-1 items-center gap-2 rounded-md border border-line bg-surface-2 px-2 text-left text-[11px] text-ink-3 transition hover:border-accent hover:text-ink-2 md:max-w-[420px]"
          aria-label="打开搜索与快捷过滤"
        >
          <Search strokeWidth={1.75} size={14} className="shrink-0" />
          <span className="truncate">搜标的 / 赛道 / 瓶颈…</span>
          <span className="code-font ml-auto hidden rounded border border-line px-1.5 py-0.5 text-[10px] sm:inline">⌘K</span>
        </button>

        <div className="ml-auto flex shrink-0 flex-wrap items-center justify-end gap-1 md:gap-2">
          <label className="flex items-center gap-1 text-[10px] text-ink-3">
            <span className="hidden lg:inline">时光机</span>
            <select
              value={selectedDate}
              onChange={(e) => onSelectDate(e.target.value)}
              className="h-8 rounded-md border border-line bg-surface px-1.5 text-[11px] text-ink outline-none focus:border-accent"
              aria-label="选择快照日期"
            >
              {dates.map((d) => (
                <option key={d} value={d}>{shortDate(d)}</option>
              ))}
            </select>
          </label>
          {active?.is_intraday && <span className="chip chip-l hidden xl:inline-flex">盘中</span>}

          <button
            type="button"
            onClick={() => onCompareMode(enableCompare ? { kind: 'none' } : { kind: 'prev_close' })}
            className={`flex h-8 items-center gap-1 rounded-md border px-2 text-[11px] transition ${
              enableCompare ? 'border-accent bg-accent/10 text-accent' : 'border-line text-ink-2 hover:border-accent'
            }`}
            aria-label="对比前收"
            aria-pressed={enableCompare}
          >
            <GitCompareArrows strokeWidth={1.75} size={14} />
            <span className="hidden sm:inline">对比前收</span>
          </button>

          {enableCompare && dates.length > 1 && (
            <select
              value={baseDate}
              onChange={(e) =>
                onCompareMode(e.target.value ? { kind: 'snapshot', baseDate: e.target.value } : { kind: 'prev_close' })
              }
              className="h-8 w-14 rounded-md border border-line bg-surface px-1 text-[11px] text-ink outline-none focus:border-accent sm:w-auto"
              aria-label="选择对比基期"
            >
              <option value="">前一交易日收盘</option>
              {dates.filter((d) => d !== selectedDate).map((d) => (
                <option key={d} value={d}>{shortDate(d)}</option>
              ))}
            </select>
          )}

          <button
            type="button"
            onClick={onToggleTheme}
            className="flex h-8 w-8 items-center justify-center rounded-md border border-line text-ink-2 hover:border-accent hover:text-accent"
            aria-label={theme === 'light' ? '切换到暗黑交易台' : '切换到纸白模式'}
            title={theme === 'light' ? '切换到暗黑' : '切换到纸白'}
          >
            {theme === 'light' ? <Moon strokeWidth={1.75} size={15} /> : <Sun strokeWidth={1.75} size={15} />}
          </button>

          <button
            type="button"
            onClick={onGotoGovernance}
            className="flex h-8 items-center gap-1 rounded-md border border-amber/40 px-2 text-[11px] text-amber hover:bg-amber/10"
            aria-label={`查看 ${warningsCount} 条口径警示`}
          >
            <ShieldAlert strokeWidth={1.75} size={14} />
            <span className="hidden sm:inline">口径</span>
            <span className="num hidden sm:inline">({warningsCount})</span>
          </button>
        </div>
      </div>
      <nav aria-label="工作台" className="mx-auto hidden max-w-[1600px] gap-1 px-5 pb-2 md:flex">
        <WorkspaceButtons {...navigation} />
      </nav>
    </div>
  );
}
