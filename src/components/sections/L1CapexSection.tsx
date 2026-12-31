import type { DrawerPayload, L1FrontierGiantsData, LedgerVerified } from '../../types/c2c';
import type { ThemeName } from '../../hooks/useTheme';
import { CapexBarChart } from '../charts/CapexBarChart';

interface Props {
  ledger: LedgerVerified | null;
  frontier?: L1FrontierGiantsData | null;
  theme: ThemeName;
  onOpen: (payload: DrawerPayload) => void;
}

export function L1CapexSection({ ledger, frontier, theme, onOpen }: Props) {
  const l1 = ledger?.l1 ?? [];
  const giants = frontier?.items ?? [];

  return (
    <section id="sec-l1" className="section-anchor mb-8">
      <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 className="serif text-[17px] font-bold">二 · L1 全球云厂资本开支与前沿算力需求</h2>
          <p className="mt-0.5 text-[11px] text-ink-2">
            传统六大厂 GAAP 指引 / 实际量级（[C] 账本 VERIFIED），外加新上市算力巨头与前沿模型需求侧独立观察。
          </p>
        </div>
        <div className="flex gap-1.5 text-[10px] text-ink-3">
          <span className="chip chip-c">[C] VERIFIED</span>
          <span className="chip">{l1.length} 条账本证据</span>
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

      {giants.length > 0 && (
        <div className="mt-5 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-[13px] font-semibold text-ink">L1 扩展 · 算力新巨头、前沿模型与国内需求侧</h3>
              <p className="text-[10px] text-ink-3">
                独立观察 · 不与上方六大厂 GAAP Capex 重复加总；新上市标的季报期数尚少，暂不混入历史 55 场 CAR 统计池。
              </p>
            </div>
            <span className="chip text-amber">独立观察 · 防双算</span>
          </div>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {giants.map((g) => (
              <button
                key={g.id}
                type="button"
                onClick={() =>
                  onOpen({
                    kind: 'evidence',
                    title: `${g.name}（${g.ticker}）· ${g.headline_metric}`,
                    state: 'S',
                    detail: `${g.sub_metric}\n\n传导路径：${g.transmission_chain}\n\n口径与防双算说明：${g.double_count_note}`,
                    source: `公开 SEC 披露 / 产业跟踪（截至 ${g.asof}）`,
                    published_at: g.asof,
                  })
                }
                className="card flex h-full flex-col p-3 text-left transition hover:border-accent"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="truncate text-[12px] font-semibold text-ink">{g.name}</div>
                    <div className="code-font text-[10px] text-ink-3">{g.ticker} · {g.category}</div>
                  </div>
                  <span className="chip shrink-0">{g.status_tag}</span>
                </div>
                <div className="num mt-2 text-[15px] font-semibold text-accent">{g.headline_metric}</div>
                <div className="mt-1 line-clamp-2 text-[10px] leading-relaxed text-ink-2">{g.sub_metric}</div>
                <div className="mt-auto border-t border-line/60 pt-2 text-[10px] leading-relaxed text-ink-3 line-clamp-2">
                  {g.transmission_chain}
                </div>
              </button>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
