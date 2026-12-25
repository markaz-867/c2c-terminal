import { ChartNoAxesCombined } from 'lucide-react';
import { useMemo, useState } from 'react';
import { ArrowUpRight, GitBranch, Info } from 'lucide-react';
import type { DivergenceItem, DrawerPayload, EventStudyCarData, LedgerVerified, LiveEquityRow, SnapshotData } from '../../types/c2c';
import type { ThemeName } from '../../hooks/useTheme';
import { compareNullable } from '../../utils/diff';
import { fmtKeyPct, fmtNum, fmtPct, isNum, NA, numClass } from '../../utils/format';
import { ConductionGraph, type GraphSelection } from '../charts/ConductionGraph';

interface Props {
  ledger: LedgerVerified;
  snapshot: SnapshotData;
  theme: ThemeName;
  onOpen: (payload: DrawerPayload) => void;
  onNavigate: (where: 'l2' | 'l3', target: string) => void;
  eventStudy: EventStudyCarData | null;
}

function median(values: number[]): number | null {
  const v = values.filter(isNum);
  if (!v.length) return null;
  const s = [...v].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/** 一 · 可交互四层传导图谱 + 链路穿透聚合卡 */
export function ChainSection({ ledger, snapshot, theme, onOpen, onNavigate, eventStudy }: Props) {
  const [selection, setSelection] = useState<GraphSelection | null>(null);

  const stats = useMemo(() => {
    if (!selection) return null;
    const pool = selection.pool;
    const dd = pool.map((r) => r.dd_hi52_pct).filter(isNum) as number[];
    const pe = pool.map((r) => r.pe_ttm).filter((v): v is number => isNum(v) && v > 0);
    const ranked = [...pool].sort((a, b) => compareNullable(b.chg_pct, a.chg_pct, 'asc'));
    return {
      pool,
      avgDd: dd.length ? dd.reduce((a, b) => a + b, 0) / dd.length : null,
      medPe: median(pe),
      best: ranked.slice(0, 3),
      worst: ranked.slice(-3).reverse(),
    };
  }, [selection]);

  const jumpTarget = () => {
    if (!selection) return;
    const base = selection.name.replace(/池$/, '');
    if (selection.layer === 'L1') {
      document.getElementById('sec-l1')?.scrollIntoView({ behavior: 'smooth' });
      return;
    }
    const isL2 = Object.keys(ledger.l2_verified_by_sector).includes(base)
      || snapshot.metal.metals.includes(base);
    onNavigate(isL2 ? 'l2' : 'l3', base);
  };

  return (
    <section className="mb-8">
      <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 className="serif text-[17px] font-bold">一 · 可交互四层传导图谱</h2>
          <p className="mt-0.5 text-[11px] text-ink-2">
            点击任意节点，上下游路径高亮并在下方穿透至 A 股定价池。
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="chip chip-s">结构映射路径 [S] · 非实证因果权重</span>
          <span className="chip">{ledger.conduction_edges.length} 条登记边</span>
        </div>
      </div>

      <div className="card p-3.5">
        <ConductionGraph
          ledger={ledger}
          snapshot={snapshot}
          theme={theme}
          selected={selection?.id ?? null}
          onSelect={setSelection}
        />
      </div>

      <div className="card mt-3 p-4">
        {!selection || !stats ? (
          <div className="flex items-center gap-2 text-[11px] text-ink-3">
            <Info size={14} />
            点击图谱中的节点，查看关联标的清单、平均回撤、中位 PE 与今日最强 / 最弱 Top3。
          </div>
        ) : (
          <>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <GitBranch size={14} className="text-accent" />
                <span className="text-[13px] font-bold">{selection.name}</span>
                <span className={`chip ${selection.layer === 'L3' ? 'chip-s' : 'chip-c'}`}>{selection.layer}</span>
                <span className="chip chip-l">{snapshot._meta.asof_date}</span>
                <span className="text-[10px] text-ink-3">链路穿透聚合卡</span>
              </div>
              <button type="button" className="chip" onClick={jumpTarget}>
                进入所属深度工作台 <ArrowUpRight size={12} />
              </button>
            </div>

            <div className="mb-3 grid grid-cols-2 gap-2 md:grid-cols-4">
              <Stat label="关联定价标的" value={`${stats.pool.length}`} unit="只" />
              <Stat label="平均距52周高" value={fmtKeyPct(stats.avgDd)} tone={numClass(stats.avgDd)} />
              <Stat label="中位 PE(TTM)" value={fmtNum(stats.medPe)} />
              <Stat label="今日均涨跌" value={fmtPct(
                stats.pool.map((r) => r.chg_pct).filter(isNum).length
                  ? stats.pool.map((r) => r.chg_pct).filter(isNum).reduce((a, b) => a + b, 0) / stats.pool.map((r) => r.chg_pct).filter(isNum).length
                  : null,
              )} />
            </div>

            <div className="grid gap-3 md:grid-cols-2">
              <TopList title="今日最强 Top3" rows={stats.best} onOpen={onOpen} up />
              <TopList title="今日最弱 Top3" rows={stats.worst} onOpen={onOpen} />
            </div>

            {stats.pool.length > 0 && (
              <details className="mt-3">
                <summary className="cursor-pointer text-[11px] font-semibold text-ink-2">
                  关联标的清单（{stats.pool.length} 只）· 点击查看档案
                </summary>
                <div className="mt-2 grid max-h-[240px] gap-1.5 overflow-y-auto sm:grid-cols-2 scrollbar-thin">
                  {stats.pool.map((r, i) => (
                    <button
                      key={`${r.code}-${i}`}
                      type="button"
                      onClick={() => onOpen({ kind: 'equity', row: r })}
                      className="flex items-center justify-between rounded border border-line px-2 py-1 text-left text-[11px] hover:border-accent"
                    >
                      <span className="truncate">{r.name} <span className="code-font text-ink-3">{r.code}</span></span>
                      <span className={`num shrink-0 ${numClass(r.chg_pct)}`}>{fmtPct(r.chg_pct)}</span>
                    </button>
                  ))}
                </div>
              </details>
            )}
          </>
        )}
      </div>

      <EventStudyPanel eventStudy={eventStudy} snapshot={snapshot} />
    </section>
  );
}

function fallbackDivergence(snapshot: SnapshotData): DivergenceItem[] {
  const kc50 = snapshot.indices.find((r) => r.code === '000688')?.d60_pct ?? null;
  const groups = new Map<string, LiveEquityRow[]>();
  [...snapshot.stocks, ...snapshot.l3.stocks, ...snapshot.metal.stocks].forEach((r) => { const key = r.sector ?? r.app ?? (r.metal ? '上游小金属材料' : null); if (key) groups.set(key, [...(groups.get(key) ?? []), r]); });
  return [...groups.entries()].map(([sector, rows]) => { const vals = rows.map((r) => r.d60_pct).filter(isNum); const avg = vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null; const excess = avg != null && kc50 != null ? avg - kc50 : null; return { sector, layer: rows.some((r) => r.app) && !rows.some((r) => r.sector) ? 'L3' : 'L2', sample_size: rows.length, avg_d60_pct: avg, kc50_d60_pct: kc50, excess_d60_vs_kc50_pct: excess, avg_dd_hi52_pct: null, avg_rs20_kc50_pct: null, median_pe_ttm: null, regime: null, breadth_ma20_pct: null, divergence_label: excess == null ? '样本口径待补齐' : excess < 0 ? '相对科创50偏弱' : '相对科创50占优' }; });
}

function EventStudyPanel({ eventStudy, snapshot }: { eventStudy: EventStudyCarData | null; snapshot: SnapshotData }) {
  const [tab, setTab] = useState<'car' | 'divergence'>('car');
  const [subset, setSubset] = useState<'season_clustered' | 'all_events' | 'capex_up' | 'nvda_only'>('season_clustered');
  const items = eventStudy?.divergence_summary.items.length ? eventStudy.divergence_summary.items : fallbackDivergence(snapshot);
  const meta = eventStudy?._meta;
  return <details className="card mt-3 p-3"><summary className="cursor-pointer text-[12px] font-semibold"><ChartNoAxesCombined size={15} strokeWidth={1.75} aria-hidden className="mr-1 inline-block align-text-bottom" />传导实证（L1 美股财报日 CAR）&amp; 赛道背离拆解</summary><div className="mt-3"><div className="mb-2 flex gap-1"><button type="button" className={`chip ${tab === 'car' ? 'border-accent text-accent' : ''}`} onClick={() => setTab('car')}>美股财报日 CAR 矩阵</button><button type="button" className={`chip ${tab === 'divergence' ? 'border-accent text-accent' : ''}`} onClick={() => setTab('divergence')}>客观背离拆解</button></div>{tab === 'car' && (eventStudy?.matrices && Object.keys(eventStudy.matrices).length ? <><div className="mb-2 rounded border border-line bg-surface-2/50 px-2 py-1.5 text-[10px] text-ink-2">独立财报季：{meta?.effective_seasons ?? NA} · 信号分布：上调 {meta?.signal_distribution?.up ?? 0} / 符合预期 {meta?.signal_distribution?.inline ?? 0} / 下调 {meta?.signal_distribution?.down ?? 0}（下调=0 无法检验下调冲击）{meta?.cost_note && <span className="ml-2">{meta.cost_note}</span>}{meta?.bias_disclosure && <span className="ml-2 text-amber">{meta.bias_disclosure}</span>}</div><select value={subset} onChange={(e) => setSubset(e.target.value as typeof subset)} className="mb-2 rounded border border-line bg-surface px-2 py-1 text-[10px]"><option value="season_clustered">按财报季独立窗口（消除同周重叠 · 主口径）</option><option value="all_events">全部财报日（55 场）</option><option value="capex_up">Capex 上调日</option><option value="nvda_only">英伟达财报日</option></select><div className="overflow-x-auto"><table className="w-full text-left text-[10px]"><thead className="bg-surface-2 text-ink-3"><tr><th className="px-2 py-1.5">赛道</th>{(['window_0_1', 'window_0_5', 'window_0_20'] as const).map((w) => <th key={w} className="px-2 py-1.5">[{w.replace('window_0_', '0, +')}] 均值/中位/胜率/n · t/p/q(FDR) · CI95</th>)}</tr></thead><tbody>{Object.entries(eventStudy.matrices).map(([sector, groups]) => <tr key={sector} className="border-t border-line"><td className="px-2 py-1.5">{sector}<div className="text-[9px] text-ink-3">vs {groups[subset].window_0_1.benchmark?.replace(/^\d+ /, '') ?? (sector === '上游小金属材料' ? '沪深300' : '科创50')}</div></td>{(['window_0_1', 'window_0_5', 'window_0_20'] as const).map((w) => { const s = groups[subset][w]; const sig = s.significant_fdr_05 === true; const status = sig ? 'FDR<0.05 显著' : s.n < 10 ? '样本不足' : '未通过多重检验'; return <td key={w} className="px-2 py-1.5 align-top"><span className={numClass(s.mean_car_pct)}>{fmtPct(s.mean_car_pct, 2)}</span> / {fmtPct(s.median_car_pct, 2)} / {fmtPct(s.win_rate_pct, 1, false)} / {s.n}<div className="mt-0.5 text-[9px] text-ink-3">t={s.t_stat == null ? NA : s.t_stat.toFixed(2)} · p(t)={s.p_value == null ? NA : s.p_value.toFixed(3)} · q(FDR)={s.p_bh == null ? NA : s.p_bh.toFixed(3)} <span className={sig ? 'font-semibold text-red-500' : 'text-ink-3'}>{status}</span></div><div className="text-[9px] text-ink-3">安慰剂漂移 {fmtPct(s.placebo_mean_car_pct, 2)} · 净冲击 {fmtPct(s.excess_over_placebo_pct, 2)}</div><div className="text-[9px] text-ink-3">95% Bootstrap CI：[{fmtPct(s.ci95_low, 2)}, {fmtPct(s.ci95_high, 2)}]</div></td>; })}</tr>)}</tbody></table></div></> : <div className="rounded border border-dashed border-amber/60 bg-amber/5 p-3 text-[10px] text-ink-2">运行 `pipeline/compute_event_study.py` 后将自动填充基于真实前复权日 K 计算的 CAR 实证矩阵（零编造）。</div>)}{tab === 'divergence' && <><div className="overflow-x-auto"><table className="w-full text-left text-[10px]"><thead className="bg-surface-2 text-ink-3"><tr>{['赛道', '层', '60日均涨跌', '科创50', '超额背离', '距52周高', 'PE(TTM)', '状态 / 归因'].map((h) => <th key={h} className="px-2 py-1.5">{h}</th>)}</tr></thead><tbody>{items.map((i) => <tr key={`${i.layer}-${i.sector}`} className="border-t border-line"><td className="px-2 py-1.5">{i.sector}</td><td className="px-2 py-1.5">{i.layer}</td><td className={`px-2 py-1.5 ${numClass(i.avg_d60_pct)}`}>{fmtPct(i.avg_d60_pct, 1)}</td><td className="px-2 py-1.5 num">{fmtPct(i.kc50_d60_pct, 1)}</td><td className={`px-2 py-1.5 ${numClass(i.excess_d60_vs_kc50_pct)}`}>{fmtPct(i.excess_d60_vs_kc50_pct, 1)}</td><td className="px-2 py-1.5 num">{fmtPct(i.avg_dd_hi52_pct, 1)}</td><td className="px-2 py-1.5 num">{fmtNum(i.median_pe_ttm)}</td><td className="px-2 py-1.5">{i.regime ?? NA} · {i.divergence_label}</td></tr>)}</tbody></table></div><div className="mt-2 grid gap-1 text-[10px] text-ink-2"><div>[S] 研究待证清单：L1 Capex 兑现节奏 <span className="text-amber">待验证</span></div><div>[S] 国内算力资本开支 <span className="text-amber">待验证</span></div><div>[S] L3 应用 ARR 变现 <span className="text-amber">待验证</span></div></div></>}</div></details>;
}

function Stat({ label, value, unit, tone }: { label: string; value: string; unit?: string; tone?: string }) {
  return (
    <div className="rounded border border-line bg-surface-2/50 p-2">
      <div className="text-[10px] text-ink-3">{label}</div>
      <div className={`num mt-1 text-[15px] font-semibold ${tone ?? ''}`}>
        {value} {unit && <span className="text-[10px] font-normal text-ink-3">{unit}</span>}
      </div>
    </div>
  );
}

function TopList({ title, rows, onOpen, up = false }: {
  title: string;
  rows: LiveEquityRow[];
  onOpen: (p: DrawerPayload) => void;
  up?: boolean;
}) {
  return (
    <div>
      <div className={`mb-1.5 text-[11px] font-semibold ${up ? 'text-up' : 'text-down'}`}>{title}</div>
      <div className="space-y-1">
        {rows.map((r, i) => (
          <button
            key={`${r.code}-${i}`}
            type="button"
            onClick={() => onOpen({ kind: 'equity', row: r })}
            className="flex w-full items-center justify-between gap-2 rounded border border-line px-2 py-1.5 text-left text-[11px] hover:border-accent"
          >
            <span className="min-w-0 truncate">{r.name} <span className="code-font text-ink-3">{r.code}</span></span>
            <span className={`num shrink-0 ${numClass(r.chg_pct)}`}>{fmtPct(r.chg_pct) === NA ? NA : fmtPct(r.chg_pct)}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
