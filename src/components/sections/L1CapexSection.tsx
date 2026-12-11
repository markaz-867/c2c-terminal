import type { DrawerPayload, LedgerVerified } from '../../types/c2c';
import type { ThemeName } from '../../hooks/useTheme';
import { CapexBarChart } from '../charts/CapexBarChart';

interface Props {
  ledger: LedgerVerified | null;
  theme: ThemeName;
  onOpen: (payload: DrawerPayload) => void;
}

export function L1CapexSection({ ledger, theme, onOpen }: Props) {
  const l1 = ledger?.l1 ?? [];

  return (
    <section id="sec-l1" className="section-anchor mb-8">
      <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 className="serif text-[17px] font-bold">二 · L1 全球云厂资本开支</h2>
          <p className="mt-0.5 text-[11px] text-ink-2">
            六大厂最新指引 / 实际量级；非同期可比加总，仅作趋势量级参考。[C] 账本 VERIFIED。
          </p>
        </div>
        <div className="flex gap-1.5 text-[10px] text-ink-3">
          <span className="chip chip-c">[C] VERIFIED</span>
          <span className="chip">{l1.length} 条证据</span>
        </div>
      </div>

      <div className="card mb-3 p-3">
        <div className="mb-1 flex items-center justify-between">
          <span className="text-[11px] font-semibold text-ink-2">六大厂 Capex 指引 / 实际（十亿美元）</span>
          <span className="text-[10px] text-ink-3">红=上调 ｜ 绿=下调 ｜ 点击柱体看证据</span>
        </div>
        <CapexBarChart l1={l1} theme={theme} onOpen={onOpen} />
      </div>

      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {l1.map((o) => (
          <button
            key={o.id}
            type="button"
            onClick={() =>
              onOpen({
                kind: 'evidence',
                title: o.title,
                state: o.state,
                detail: o.remark,
                source: o.source,
                id: o.evidence_id,
                published_at: o.published_at,
              })
            }
            className="card p-3 text-left transition hover:border-accent"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="truncate text-[12px] font-semibold">{o.entity}</div>
                <div className="num mt-1 text-[16px] font-semibold text-accent">{o.value_display}</div>
              </div>
              <span className={`chip ${o.direction === 'up' ? 'chip-l' : o.direction === 'down' ? 'chip-s' : ''}`}>
                {o.direction === 'up' ? '上调' : o.direction === 'down' ? '下调' : '参考'}
              </span>
            </div>
            <div className="mt-2 line-clamp-2 text-[10px] leading-relaxed text-ink-2">{o.remark}</div>
            <div className="mt-2 flex items-center justify-between text-[10px] text-ink-3">
              <span>{o.period} · {o.published_at}</span>
              <span className="code-font truncate">{o.evidence_id.split(':')[0]}</span>
            </div>
          </button>
        ))}
      </div>
    </section>
  );
}
