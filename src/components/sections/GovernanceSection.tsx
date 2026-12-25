import { AlertTriangle, FileCheck2, ShieldCheck } from 'lucide-react';
import type { EventStudyCarData, LedgerVerified, MetaContract } from '../../types/c2c';

interface Props {
  meta: MetaContract | null;
  ledger: LedgerVerified | null;
  eventStudy: EventStudyCarData | null;
}

export function GovernanceSection({ meta, ledger, eventStudy }: Props) {
  const warnings = meta?.warnings ?? [];
  const required = new Set<(typeof warnings)[number]>();
  for (const topic of [/样本|统计/, /幸存者|复权/, /盘中|收盘/]) {
    const match = warnings.find(w => !required.has(w) && topic.test(w.text));
    if (match) required.add(match);
  }
  for (const warning of warnings) {
    if (required.size >= 3) break;
    required.add(warning);
  }
  const remaining = warnings.filter(w => !required.has(w));
  const renderWarnings = (items: typeof warnings) => (
    <ol className="space-y-2">
      {items.map((w) => (
        <li key={w.key} className="flex gap-2 rounded border border-line bg-surface-2/40 px-2.5 py-2 text-[11px] leading-relaxed">
          <span className="num shrink-0 font-semibold text-amber">{String(warnings.indexOf(w) + 1).padStart(2, '0')}</span>
          <span className="text-ink-2">{w.text}</span>
        </li>
      ))}
    </ol>
  );
  const sources = meta?.data_sources ?? [];

  return (
    <section className="mb-8">
      <div className="mb-3">
        <h2 className="serif text-[17px] font-bold">七 · 数据契约、项目状态与口径警示</h2>
        <p className="mt-0.5 text-[11px] text-ink-2">
          四态隔离 · 不补零 · 不调和 · 不含因果结论；{warnings.length} 条警示与 13 个装配契约完整保留。
        </p>
      </div>

      <div className="grid gap-4 xl:grid-cols-3">
        <div className="card p-4 xl:col-span-2">
          <div className="mb-3 flex items-center justify-between">
            <div className="flex items-center gap-2 text-[12px] font-semibold">
              <AlertTriangle size={14} strokeWidth={1.75} className="text-amber" /> 必读口径
            </div>
            <span className="chip chip-l">{warnings.length} 条</span>
          </div>
          {renderWarnings([...required])}
          {!!remaining.length && <details className="mt-3">
            <summary className="mb-2 cursor-pointer text-xs text-ink-2">展开其余 {remaining.length} 条完整口径警示（参考与归档）</summary>
            {renderWarnings(remaining)}
          </details>}
        </div>

        <div className="space-y-4">
          <div className="card p-4">
            <div className="mb-2 flex items-center gap-2 text-[12px] font-semibold">
              <ShieldCheck size={14} strokeWidth={1.75} className="text-accent" /> 项目边界声明
            </div>
            <div className="space-y-2"><div><span className="chip chip-l">1.0/2.0 历史账本门禁</span> <span className="text-[10px] text-ink-2">{meta?.release_gate ?? '—'}</span></div><div className="text-[10px] leading-relaxed text-ink-2">原始 18 条传导边因缺连续月度基本面序列，仍维持 [S] 结构映射。</div>{eventStudy?._meta && <div><span className="chip chip-c">3.1 已接入</span> <span className="text-[10px] text-ink-2">{eventStudy._meta.event_count ?? '—'} 场 L1 财报 / {eventStudy._meta.effective_seasons ?? '—'} 个独立财报季 CAR（含 t 检验与 95% CI）</span></div>}</div>
            <p className="mt-2 text-[11px] leading-relaxed text-ink-2">
              保留真实边界：L1 / L2 / L3 缺少 ≥12 个月连续月度序列，CAR=None 属窗口不足；
              [C] 与 [S] 冲突处并列呈现，不作算术调和。账本事实日志 {meta?.ledger_rows ?? 0} 行。
            </p>
          </div>

          <div className="card p-4">
            <div className="mb-2 flex items-center gap-2 text-[12px] font-semibold">
              <FileCheck2 size={14} strokeWidth={1.75} className="text-purple" /> [C] 账本覆盖
            </div>
            <div className="space-y-1 text-[11px] text-ink-2">
              <div>L1 观测 <span className="num font-semibold">{ledger?.l1.length ?? 0}</span> 条</div>
              <div>L2 VERIFIED <span className="num font-semibold">
                {ledger ? Object.values(ledger.l2_verified_by_sector).reduce((n, a) => n + a.length, 0) : 0}
              </span> 条 · 覆盖 {Object.keys(ledger?.l2_verified_by_sector ?? {}).length} 赛道</div>
              <div>L3 VERIFIED <span className="num font-semibold">{ledger?.l3_verified.length ?? 0}</span> 条</div>
              <div>传导边 <span className="num font-semibold">{ledger?.conduction_edges.length ?? 0}</span> 条 [S] 结构映射</div>
            </div>
          </div>
        </div>
      </div>

      <div className="card mt-4 overflow-hidden">
        <div className="border-b border-line px-3 py-2 text-[12px] font-semibold">
          13 个数据源装配契约
        </div>
        <div className="table-shell scrollbar-thin">
          <table className="market-table">
            <thead>
              <tr>
                <th className="sticky-col left-0 text-left">#</th>
                <th className="text-left">路径</th>
                <th className="text-left">类型 / 状态</th>
                <th className="text-left">登记说明</th>
              </tr>
            </thead>
            <tbody>
              {sources.map((s) => (
                <tr key={`${s.idx}-${s.path}`}>
                  <td className="sticky-col left-0 num text-ink-3">{s.idx}</td>
                  <td className="code-font text-[11px]">{s.path}</td>
                  <td>
                    <span className="chip">{s.type}</span>{' '}
                    <span className={`chip ${s.state === 'C' ? 'chip-c' : s.state === 'S' ? 'chip-s' : 'chip-l'}`}>{s.state}</span>
                  </td>
                  <td className="whitespace-normal text-[11px] leading-relaxed text-ink-2">{s.desc}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <p className="mt-3 text-[10px] leading-relaxed text-ink-3">
        研究监测口径与行情整理，不构成投资建议；页面展示对齐与传导穿透路径，不作因果结论与收益承诺。
      </p>
    </section>
  );
}
