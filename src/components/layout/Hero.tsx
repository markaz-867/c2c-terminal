import { Activity, Cpu, Layers, TrendingUp } from 'lucide-react';
import { BrandLogo } from '../common/BrandLogo';
import type {
  BoardsData,
  CompareMode,
  LedgerVerified,
  SnapshotData,
  SnapshotIndexItem,
} from '../../types/c2c';
import type { DiffResult } from '../../utils/diff';
import { compareLabel } from '../../utils/diff';
import { fmtNum, fmtPct, numClass, shortDate } from '../../utils/format';

interface Props {
  snapshot: SnapshotData | null;
  indexItem: SnapshotIndexItem | null;
  ledger: LedgerVerified | null;
  boards: BoardsData | null;
  compareMode: CompareMode;
  diff: DiffResult;
}

interface Kpi {
  label: string;
  value: string;
  unit: string;
  sub: string;
  tone: string;
  icon: typeof Activity;
  delta?: string;
}

export function Hero({ snapshot, indexItem, ledger, boards, compareMode, diff }: Props) {
  const l1Total = ledger?.l1.find((x) => x.entity.includes('六大厂合计'))?.value_num ?? null;
  const l2Sectors = boards?.l2_boards.length ?? 0;
  const l2Verified = ledger
    ? Object.values(ledger.l2_verified_by_sector).reduce((sum, list) => sum + list.length, 0)
    : 0;
  const l3Apps = snapshot?.l3.apps.length ?? 0;
  const l3Unique = snapshot?.l3.stock_unique.length ?? 0;
  const shIndex = snapshot?.indices.find((r) => r.name === '上证指数') ?? null;
  const shDiff = shIndex ? diff.rows.get(shIndex.code) : undefined;
  const isIntraday = Boolean(indexItem?.is_intraday);

  const kpis: Kpi[] = [
    {
      label: 'L1 · 全球云厂资本开支',
      value: fmtNum(l1Total, 0),
      unit: '十亿美元',
      sub: '六大厂最新指引量级（非同期可比）',
      tone: 'text-accent',
      icon: Cpu,
    },
    {
      label: 'L2 · 半导体产业链赛道',
      value: String(l2Sectors),
      unit: '赛道',
      sub: `18 条账本 [C]（按模块展开 ${l2Verified} 处）· 含上游小金属`,
      tone: 'text-slate',
      icon: Layers,
    },
    {
      label: 'L3 · AI 应用观察池',
      value: String(l3Apps),
      unit: '应用',
      sub: `${l3Unique} 只唯一标的 · 结构一致 ≠ 数据齐备`,
      tone: 'text-purple',
      icon: Activity,
    },
    {
      label: 'L4 · A 股定价端',
      value: shIndex ? fmtNum(shIndex.last, 2) : '—',
      unit: '上证指数',
      sub: isIntraday ? '盘中快照 · 非全日收盘' : '指数行情',
      tone: 'text-ink',
      icon: TrendingUp,
      delta: shDiff?.deltaPct != null ? fmtPct(shDiff.deltaPct, 2) : undefined,
    },
  ];

  return (
    <header className="mb-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <BrandLogo className="h-8 w-8 shrink-0 rounded-lg shadow-sm md:h-9 md:w-9" />
            <h1 className="serif text-[22px] font-bold leading-tight tracking-tight md:text-[26px]">
              C2C 传导台 <span className="text-accent">3.5</span>
            </h1>
            <span className="chip chip-s">择时决策系统</span>
            <span className="chip chip-c">四层可穿透</span>
          </div>
          <p className="mt-1 text-[12px] text-ink-2">
            从 L1 资本开支 → L2 半导体与材料 → L3 AI 应用 → L4 A 股定价，逐层对齐而非因果归因。
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-[11px]">
          {indexItem && (
            <span className={`chip ${isIntraday ? 'chip-l' : 'chip-c'}`}>
              {shortDate(indexItem.date)} {indexItem.quote_ts_bjt.slice(11, 16)}
              <span className="font-semibold">{isIntraday ? '盘中 [L]' : '全日收盘 [L]'}</span>
            </span>
          )}
          {compareMode.kind !== 'none' && (
            <span className="chip chip-l">对比模式 · {compareLabel(compareMode)}</span>
          )}
        </div>
      </div>

      <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {kpis.map((k) => {
          const Icon = k.icon;
          return (
            <div key={k.label} className="card p-3.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] text-ink-2">{k.label}</span>
                <Icon size={14} className={k.tone} />
              </div>
              <div className="mt-2 flex items-baseline gap-1.5">
                <span className={`num text-[19px] font-semibold leading-none sm:text-[25px] ${k.tone}`}>{k.value}</span>
                <span className="whitespace-nowrap text-[11px] text-ink-3">{k.unit}</span>
                {k.delta && (
                  <span className={`num ml-auto text-[11px] ${numClass(shIndex?.chg_pct)}`}>Δ {k.delta}</span>
                )}
              </div>
              <div className="mt-2 truncate text-[10px] text-ink-3" title={k.sub}>
                {k.sub}
              </div>
            </div>
          );
        })}
      </div>

      <p className="mt-3 text-[10px] leading-relaxed text-ink-3">
        研究监测口径与行情整理，不构成投资建议；页面展示对齐与传导穿透路径，不作因果结论与收益承诺。
      </p>
    </header>
  );
}
