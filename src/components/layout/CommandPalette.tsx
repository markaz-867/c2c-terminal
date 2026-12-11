import { useEffect, useMemo, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent } from 'react';
import { ArrowDown, ArrowUp, CornerDownLeft, Search, X } from 'lucide-react';
import type { SearchKind, SearchPreset, SearchResult } from '../../types/c2c';

interface Props {
  open: boolean;
  onClose: () => void;
  search: (query: string, preset: SearchPreset | null) => SearchResult[];
  onPick: (result: SearchResult) => void;
}

const PRESETS: [SearchPreset, string][] = [
  ['drawdown', '深度回撤 (>40%)'],
  ['lowpe', '低估值 (PE 0~35)'],
  ['gainers', '今日领涨 (>+3%)'],
  ['losers', '今日急跌 (<-4%)'],
  ['low3y', '3 年底位区 (位置 <25%)'],
];

const KIND_LABEL: Record<SearchKind, string> = {
  equity: '标的',
  sector: 'L2 赛道',
  app: 'L3 应用',
  metal: '小金属',
  l1: 'L1 观测',
  catalyst: '催化',
};

/** 全局 Cmd+K 闪电检索面板 */
export function CommandPalette({ open, onClose, search, onPick }: Props) {
  const [query, setQuery] = useState('');
  const [preset, setPreset] = useState<SearchPreset | null>(null);
  const [active, setActive] = useState(0);

  const results = useMemo(() => (open ? search(query, preset) : []), [open, search, query, preset]);

  useEffect(() => { setActive(0); }, [query, preset]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const onInputKey = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((i) => Math.min(i + 1, results.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((i) => Math.max(i - 1, 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const r = results[active];
      if (r) onPick(r);
    }
  };

  return (
    <div className="fixed inset-0 z-[70]" role="presentation">
      <div className="absolute inset-0 bg-black/45" onClick={onClose} aria-hidden="true" />
      <div
        className="absolute left-1/2 top-[10vh] w-[min(680px,94vw)] -translate-x-1/2 overflow-hidden rounded-xl border border-line bg-surface shadow-drawer"
        role="dialog"
        aria-modal="true"
        aria-label="全局闪电检索"
      >
        <div className="flex items-center gap-2 border-b border-line px-3 py-2.5">
          <Search size={16} className="shrink-0 text-accent" />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onInputKey}
            placeholder="搜索标的 / 代码 / 赛道 / 催化，或选择下方投研预设…"
            className="h-8 min-w-0 flex-1 bg-transparent text-[13px] outline-none placeholder:text-ink-3"
            aria-label="全局检索关键词"
          />
          <button type="button" onClick={onClose} className="rounded p-1 text-ink-3 hover:bg-surface-2" aria-label="关闭检索">
            <X size={15} />
          </button>
        </div>

        <div className="flex flex-wrap gap-1.5 border-b border-line px-3 py-2">
          <button
            type="button"
            className={`chip ${!preset ? 'border-accent text-accent' : ''}`}
            onClick={() => setPreset(null)}
          >
            全部结果
          </button>
          {PRESETS.map(([key, label]) => (
            <button
              key={key}
              type="button"
              className={`chip ${preset === key ? 'border-accent text-accent' : ''}`}
              onClick={() => setPreset(preset === key ? null : key)}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="max-h-[54vh] overflow-y-auto scrollbar-thin">
          {results.map((r, i) => (
            <button
              key={r.id}
              type="button"
              onClick={() => onPick(r)}
              onMouseEnter={() => setActive(i)}
              className={`flex w-full items-center gap-3 border-b border-line px-3 py-2 text-left ${i === active ? 'bg-surface-2' : ''}`}
            >
              <span className={`chip shrink-0 ${r.kind === 'equity' ? 'chip-c' : r.kind === 'catalyst' || r.kind === 'l1' ? 'chip-l' : 'chip-s'}`}>
                {KIND_LABEL[r.kind]}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[12px] font-medium">{r.title}</span>
                <span className="block truncate text-[10px] text-ink-3">{r.sub}</span>
              </span>
              {i === active && <CornerDownLeft size={13} className="shrink-0 text-accent" />}
            </button>
          ))}
          {!results.length && (
            <div className="py-10 text-center text-[11px] italic text-ink-3">
              未命中真实数据索引；请尝试代码、名称或切换投研预设
            </div>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-line px-3 py-1.5 text-[10px] text-ink-3">
          <span className="flex items-center gap-1"><ArrowUp size={11} /><ArrowDown size={11} /> 选择 · Enter 打开 · Esc 关闭</span>
          <span className="num">命中 {results.length} 条（最多 40）</span>
        </div>
      </div>
    </div>
  );
}
