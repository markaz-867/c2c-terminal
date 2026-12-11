import { useMemo, useState } from 'react';
import { ArrowUpRight, CalendarClock, GitBranch, Network, Workflow } from 'lucide-react';
import type {
  BoardsData,
  DrawerPayload,
  LedgerVerified,
  SnapshotData,
} from '../../types/c2c';

const scrollTo = (id: string) =>
  document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });

export function ChainPlaceholder({
  ledger,
  onOpen,
}: {
  ledger: LedgerVerified | null;
  onOpen: (p: DrawerPayload) => void;
}) {
  const edges = ledger?.conduction_edges ?? [];
  return (
    <section id="sec-chain" className="section-anchor mb-8">
      <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 className="serif text-[17px] font-bold">一 · 四层传导图谱</h2>
          <p className="mt-0.5 text-[11px] text-ink-2">
            L1 → L2 → L3 → L4 结构映射路径 [S] ｜ 仅作产业链对齐，非实证因果权重。
          </p>
        </div>
        <span className="chip chip-s">M3 可交互桑基图锚点 · {edges.length} 条边</span>
      </div>
      <div className="card p-4">
        <div className="mb-3 flex items-center gap-2 text-[12px] font-semibold">
          <Network size={14} className="text-accent" /> 已登记的传导机制（真实数据预览）
        </div>
        <div className="grid gap-2 md:grid-cols-2">
          {edges.slice(0, 8).map((e) => (
            <button
              key={e.id}
              type="button"
              onClick={() =>
                onOpen({
                  kind: 'evidence',
                  title: `${e.fromLayer} ${e.fromId} → ${e.toLayer} ${e.toId}`,
                  state: e.state,
                  grade: 'I',
                  detail: e.mechanism,
                  source: `结构映射权重 ${e.weight}/5（非实证弹性）`,
                  id: e.id,
                })
              }
              className="flex items-center gap-2 rounded border border-line px-2.5 py-2 text-left text-[11px] hover:border-accent"
            >
              <GitBranch size={12} className="shrink-0 text-accent" />
              <span className="shrink-0 code-font text-ink-3">{e.fromLayer}→{e.toLayer}</span>
              <span className="truncate text-ink-2">{e.mechanism}</span>
            </button>
          ))}
        </div>
        <p className="mt-3 text-[10px] text-ink-3">
          M3 将在此处渲染点击高亮全链路的交互图谱与链路穿透聚合卡；当前为真实传导边列表，未使用任何示意数据。
        </p>
      </div>
    </section>
  );
}

export function L2Placeholder({ boards, snapshot }: { boards: BoardsData | null; snapshot: SnapshotData | null }) {
  const counts = useMemo(() => {
    const m = new Map<string, number>();
    snapshot?.stocks.forEach((r) => {
      if (r.sector) m.set(r.sector, (m.get(r.sector) ?? 0) + 1);
    });
    return m;
  }, [snapshot]);

  const sectors = boards?.l2_boards.map((b) => b.title.split('：')[0].split(' / ')[0]) ?? [];

  return (
    <section id="sec-l2" className="section-anchor mb-8">
      <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 className="serif text-[17px] font-bold">三 · L2 半导体八赛道工作台</h2>
          <p className="mt-0.5 text-[11px] text-ink-2">含第八赛道「上游小金属」；[S] 研究快照 asof {boards?._meta.ref_asof ?? '—'}。</p>
        </div>
        <span className="chip chip-s">M3 懒加载工作台锚点 · {sectors.length} 赛道</span>
      </div>
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        {sectors.map((s) => (
          <button key={s} type="button" onClick={() => scrollTo('tbl-l2-stock')} className="card p-3 text-left transition hover:border-accent">
            <div className="flex items-center justify-between gap-2">
              <span className="truncate text-[12px] font-semibold">{s}</span>
              <Workflow size={13} className="shrink-0 text-slate" />
            </div>
            <div className="num mt-2 text-[16px] font-semibold text-accent">{counts.get(s) ?? 0} <span className="text-[10px] font-normal text-ink-3">行在册</span></div>
            <div className="mt-1 text-[10px] text-ink-3">点击查看该赛道行情总表</div>
          </button>
        ))}
      </div>
    </section>
  );
}

export function L3Placeholder({ snapshot, ledger }: { snapshot: SnapshotData | null; ledger: LedgerVerified | null }) {
  const apps = snapshot?.l3.apps ?? [];
  const verified = ledger?.l3_verified.length ?? 0;

  return (
    <section id="sec-l3" className="section-anchor mb-8">
      <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 className="serif text-[17px] font-bold">四 · L3 AI 应用七板块</h2>
          <p className="mt-0.5 text-[11px] text-ink-2">主题编排观察池，非账本观测；结构一致 ≠ 数据齐备。</p>
        </div>
        <span className="chip chip-s">M3 七应用懒加载锚点</span>
      </div>
      <div className="card p-4">
        <div className="mb-3 flex flex-wrap items-center gap-2 text-[11px]">
          <span className="chip chip-c">[C] L3 VERIFIED {verified} 条</span>
          <span className="chip chip-na">[—] 缺口如实留白，不编造</span>
        </div>
        <div className="grid gap-2 md:grid-cols-2 lg:grid-cols-4">
          {apps.map((a, i) => (
            <button key={a.name} type="button" onClick={() => scrollTo('tbl-l3-stock')} className="rounded border border-line px-2.5 py-2 text-left hover:border-purple">
              <div className="truncate text-[11px] font-semibold">{a.name}</div>
              <div className="num mt-1 text-[10px] text-ink-3">
                个股 {snapshot?.l3.by_app_stocks[i]?.length ?? 0} · ETF {snapshot?.l3.by_app_etfs[i]?.length ?? 0}
              </div>
            </button>
          ))}
        </div>
        <p className="mt-3 text-[10px] text-ink-3">
          M3 将在此处渲染七个应用的懒加载深度工作台与真实缺口可视化条；上方计数直接来自 [L] 快照 l3.apps。
        </p>
      </div>
    </section>
  );
}

export function CalendarPlaceholder({
  boards,
  onOpen,
}: {
  boards: BoardsData | null;
  onOpen: (p: DrawerPayload) => void;
}) {
  const all = boards?.catalysts ?? [];
  const [sector, setSector] = useState('');
  const [onlyKey, setOnlyKey] = useState(false);
  const [grade, setGrade] = useState('');
  const [showAll, setShowAll] = useState(false);

  const sectors = useMemo(() => [...new Set(all.map((c) => c.sector))].sort(), [all]);
  const filtered = all.filter(
    (c) =>
      (!sector || c.sector === sector) &&
      (!onlyKey || c.isKey) &&
      (!grade || c.grade === grade),
  );
  const shown = showAll ? filtered : filtered.slice(0, 8);

  return (
    <section id="sec-calendar" className="section-anchor mb-8">
      <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 className="serif text-[17px] font-bold">五 · 全链路统一催化日历</h2>
          <p className="mt-0.5 text-[11px] text-ink-2">[S] 研究快照 · 按赛道 / 关键节点 / 分级筛选，点击卡片查看全文。</p>
        </div>
        <span className="chip chip-s">{filtered.length} / {all.length} 条</span>
      </div>
      <div className="card p-3.5">
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <CalendarClock size={14} className="text-amber" />
          <select value={sector} onChange={(e) => setSector(e.target.value)} className="h-7 rounded border border-line bg-surface px-1.5 text-[11px]" aria-label="按赛道筛选催化">
            <option value="">全部赛道</option>
            {sectors.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
          <select value={grade} onChange={(e) => setGrade(e.target.value)} className="h-7 rounded border border-line bg-surface px-1.5 text-[11px]" aria-label="按分级筛选催化">
            <option value="">全部分级</option>
            <option value="F">[F] 事实</option>
            <option value="I">[I] 推断</option>
            <option value="O">[O] 观点</option>
          </select>
          <label className="flex items-center gap-1 text-[11px] text-ink-2">
            <input type="checkbox" checked={onlyKey} onChange={(e) => setOnlyKey(e.target.checked)} />
            仅看关键节点
          </label>
        </div>
        <div className="grid gap-2 md:grid-cols-2">
          {shown.map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => onOpen({ kind: 'catalyst', item: c })}
              className="rounded border border-line px-2.5 py-2 text-left hover:border-accent"
            >
              <div className="flex items-center gap-2 text-[10px] text-ink-3">
                <span className="num">{c.window}</span>
                <span className="chip">[{c.grade}]</span>
                {c.isKey && <span className="chip chip-l">关键</span>}
                <span className="ml-auto code-font">{c.id}</span>
              </div>
              <div className="mt-1 truncate text-[11px] font-medium">{c.title}</div>
              <div className="mt-0.5 truncate text-[10px] text-ink-3">{c.sector} · {c.source}</div>
            </button>
          ))}
        </div>
        {filtered.length > 8 && (
          <button type="button" className="chip mt-3" onClick={() => setShowAll((v) => !v)}>
            {showAll ? '收起' : `展开全部 ${filtered.length} 条`} <ArrowUpRight size={12} />
          </button>
        )}
      </div>
    </section>
  );
}
