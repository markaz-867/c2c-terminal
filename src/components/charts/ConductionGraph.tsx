import { useEffect, useMemo } from 'react';
import type { LedgerVerified, LiveEquityRow, SnapshotData } from '../../types/c2c';
import type { ThemeName } from '../../hooks/useTheme';
import { useEChart } from '../../hooks/useEChart';
import { getChartTheme } from '../../utils/chartTheme';
import { fmtKeyPct, fmtPct, isNum } from '../../utils/format';
import type { ECOption } from './echartsSetup';

type Layer = 'L1' | 'L2' | 'L3' | 'L4';

export interface GraphSelection {
  id: string;
  name: string;
  layer: Layer;
  pool: LiveEquityRow[];
}

interface Props {
  ledger: LedgerVerified;
  snapshot: SnapshotData;
  theme: ThemeName;
  selected: string | null;
  onSelect: (s: GraphSelection | null) => void;
}

interface GNode {
  id: string;
  name: string;
  depth: number;
  layer: Layer;
  itemStyle: { color: string; opacity: number };
  label: { opacity: number };
}
interface GLink {
  source: string;
  target: string;
  value: number;
  lineStyle: { opacity: number };
}
interface ModelNode {
  id: string;
  name: string;
  layer: Layer;
  pool: LiveEquityRow[];
}
interface Link { source: string; target: string; value: number }

const LAYER_COLORS: Record<Layer, string> = {
  L1: 'accent',
  L2: 'slate',
  L3: 'purple',
  L4: 'up',
};

function mean(values: number[]): number | null {
  const v = values.filter(isNum);
  if (!v.length) return null;
  return v.reduce((a, b) => a + b, 0) / v.length;
}

/** 四层传导图谱：L1 资本开支 → L2 赛道 → L3 应用 → L4 定价池 */
export function ConductionGraph({ ledger, snapshot, theme, selected, onSelect }: Props) {
  const t = getChartTheme(theme);

  const model = useMemo(() => {
    const edgeIds = new Set(ledger.conduction_edges.flatMap((e) => [e.fromId, e.toId]));
    const l1 = ledger.l1.filter((x) => edgeIds.has(x.entity)).map((x) => x.entity);
    const l2 = Object.keys(ledger.l2_verified_by_sector);
    const l3 = snapshot.l3.apps.map((a) => a.name);

    const poolOf = (name: string): LiveEquityRow[] => {
      if (l2.includes(name)) {
        return name === '上游小金属'
          ? snapshot.metal.stock_unique
          : snapshot.stocks.filter((r) => r.sector === name);
      }
      const i = l3.indexOf(name);
      return [...(snapshot.l3.by_app_stocks[i] ?? []), ...(snapshot.l3.by_app_etfs[i] ?? [])];
    };

    const nodes: ModelNode[] = [];
    l1.forEach((name) => nodes.push({ id: `L1:${name}`, name, layer: 'L1', pool: [] }));
    l2.forEach((name) => nodes.push({ id: `L2:${name}`, name, layer: 'L2', pool: poolOf(name) }));
    l3.forEach((name) => nodes.push({ id: `L3:${name}`, name, layer: 'L3', pool: poolOf(name) }));
    [...l2, ...l3].forEach((name) => {
      nodes.push({ id: `L4:${name}池`, name: `${name}池`, layer: 'L4', pool: poolOf(name) });
    });

    const links: Link[] = ledger.conduction_edges.map((e) => ({
      source: `${e.fromLayer}:${e.fromId}`,
      target: `${e.toLayer}:${e.toId}`,
      value: e.weight,
    }));
    [...l2, ...l3].forEach((name) => {
      links.push({
        source: `L2:${name}`,
        target: `L4:${name}池`,
        value: Math.max(1, Math.min(5, Math.round(Math.sqrt(poolOf(name).length)))),
      });
      if (l3.includes(name)) {
        links.push({
          source: `L3:${name}`,
          target: `L4:${name}池`,
          value: Math.max(1, Math.min(5, Math.round(Math.sqrt(poolOf(name).length)))),
        });
      }
    });

    const byId = new Map(nodes.map((n) => [n.id, n]));
    const validLinks = links.filter((l) => byId.has(l.source) && byId.has(l.target));

    // 递归下游穿透：L1 节点必须沿 L1→L2→L3→L4 汇总所有可达标的（按 code 去重）
    const adjacency = new Map<string, string[]>();
    validLinks.forEach((l) => {
      adjacency.set(l.source, [...(adjacency.get(l.source) ?? []), l.target]);
    });
    const ownPool = new Map(nodes.map((n) => [n.id, n.pool]));
    nodes.forEach((n) => {
      const seen = new Set<string>();
      const merged: LiveEquityRow[] = [];
      const codes = new Set<string>();
      const walk = (id: string) => {
        if (seen.has(id)) return;
        seen.add(id);
        (ownPool.get(id) ?? []).forEach((r) => {
          if (!codes.has(r.code)) {
            codes.add(r.code);
            merged.push(r);
          }
        });
        (adjacency.get(id) ?? []).forEach(walk);
      };
      walk(n.id);
      n.pool = merged;
    });

    return { nodes, links: validLinks, byId };
  }, [ledger, snapshot]);

  // 时光机切换日期时，自动用当前最新 snapshot 的穿透池刷新已选中节点，杜绝显示旧日期数据
  useEffect(() => {
    if (!selected) return;
    const node = model.byId.get(selected);
    if (node) {
      onSelect({ id: node.id, name: node.name, layer: node.layer, pool: node.pool });
    }
  }, [model, selected, onSelect]);

  const highlight = useMemo(() => {
    if (!selected) return null;
    const keep = new Set<string>([selected]);
    const relatedLinks = new Set<number>();
    const queue = [selected];
    while (queue.length) {
      const cur = queue.shift()!;
      model.links.forEach((l, i) => {
        if (l.source === cur && !keep.has(l.target)) {
          keep.add(l.target); relatedLinks.add(i); queue.push(l.target);
        } else if (l.target === cur && !keep.has(l.source)) {
          keep.add(l.source); relatedLinks.add(i); queue.push(l.source);
        } else if (l.source === cur || l.target === cur) {
          relatedLinks.add(i);
        }
      });
    }
    return { keep, relatedLinks };
  }, [selected, model]);

  const option = useMemo<ECOption>(() => {
    const depth: Record<Layer, number> = { L1: 0, L2: 1, L3: 2, L4: 3 };
    const data: GNode[] = model.nodes.map((n) => {
      const on = !highlight || highlight.keep.has(n.id);
      return {
        id: n.id,
        name: n.name,
        depth: depth[n.layer],
        layer: n.layer,
        itemStyle: { color: t[String(LAYER_COLORS[n.layer]) as keyof typeof t] as string, opacity: on ? 0.95 : 0.28 },
        // 未高亮节点仍保持可读对比度，避免静态状态下节点名看不清
        label: { opacity: on ? 1 : 0.5 },
      };
    });
    const links: GLink[] = model.links.map((l, i) => ({
      source: l.source,
      target: l.target,
      value: l.value,
      lineStyle: { opacity: !highlight ? 0.35 : highlight.relatedLinks.has(i) ? 0.75 : 0.05 },
    }));
    return {
      animationDuration: 500,
      tooltip: {
        trigger: 'item',
        backgroundColor: t.surface,
        borderColor: t.axis,
        textStyle: { color: t.text, fontSize: 11 },
        formatter: (params: { dataType?: string; data?: unknown; name?: string }) => {
          if (params.dataType === 'edge') return '结构映射路径 [S] · 非实证因果权重';
          const name = (params.data as GNode | undefined)?.name ?? params.name ?? '';
          const node = model.nodes.find((n) => n.name === name);
          if (!node) return '';
          return [
            `<b>${node.name}</b> · ${node.layer}`,
            `关联定价标的 ${node.pool.length} 只`,
            `平均距52周高 ${fmtKeyPct(mean(node.pool.map((r) => r.dd_hi52_pct ?? NaN)))}`,
            `今日均涨跌 ${fmtPct(mean(node.pool.map((r) => r.chg_pct ?? NaN)))}`,
            '<span style="color:#94A3B8">点击高亮全链路并查看穿透聚合卡</span>',
          ].join('<br/>');
        },
      },
      series: [
        {
          type: 'sankey',
          left: 10,
          right: 108,
          top: 12,
          bottom: 12,
          nodeWidth: 12,
          nodeGap: 7,
          data,
          links,
          emphasis: { focus: 'adjacency' },
          label: { color: t.text, fontSize: 10, position: 'right', overflow: 'truncate', width: 96 },
          lineStyle: { color: 'gradient', opacity: 0.35, curveness: 0.5 },
          nodeAlign: 'justify',
        },
      ],
    };
  }, [model, highlight, t]);

  const { ref, chartRef } = useEChart(option);

  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    const handler = (params: { dataType?: string; data?: unknown }) => {
      if (params.dataType !== 'node') return;
      const node = params.data as { id?: string } | undefined;
      if (!node?.id) return;
      const n = model.byId.get(node.id);
      if (n) onSelect({ id: n.id, name: n.name, layer: n.layer, pool: n.pool });
    };
    chart.on('click', handler);
    return () => { chart.off('click', handler); };
  }, [chartRef, model, onSelect]);

  const onMobileSelect = (id: string) => {
    const n = model.byId.get(id);
    if (n) onSelect({ id: n.id, name: n.name, layer: n.layer, pool: n.pool });
  };

  const layers: Layer[] = ['L1', 'L2', 'L3', 'L4'];

  return (
    <div>
      <div className="hidden md:block">
        <div ref={ref} className="h-[440px] w-full" role="img" aria-label="四层传导桑基图" />
      </div>
      <div className="space-y-3 md:hidden">
        {layers.map((layer) => (
          <div key={layer}>
            <div className="mb-1 text-[11px] font-semibold text-ink-2">
              {layer} · {layer === 'L1' ? '资本开支' : layer === 'L2' ? '半导体与材料' : layer === 'L3' ? 'AI 应用' : 'A 股定价池'}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {model.nodes.filter((n) => n.layer === layer).map((n) => (
                <button
                  key={n.id}
                  type="button"
                  onClick={() => onMobileSelect(n.id)}
                  className={`chip ${selected === n.id ? 'border-accent text-accent' : ''}`}
                >
                  {n.name}
                  {n.pool.length > 0 && <span className="num text-ink-3">{n.pool.length}</span>}
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>
      <div className="mt-1 text-[10px] text-ink-3">
        结构映射路径 [S] ｜ 仅作产业链对齐，非实证因果权重。L4 定价池由当前 [L] 快照真实标的按赛道 / 应用分组派生，非新增账本观测。
      </div>
    </div>
  );
}
