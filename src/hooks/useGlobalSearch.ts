import { useMemo } from 'react';
import type {
  BoardsData,
  DrawerPayload,
  LedgerVerified,
  LiveEquityRow,
  SearchKind,
  SearchPreset,
  SearchResult,
  SnapshotData,
} from '../types/c2c';
import { isNum } from '../utils/format';

interface Inputs {
  snapshot: SnapshotData | null;
  ledger: LedgerVerified | null;
  boards: BoardsData | null;
}

function equityResult(row: LiveEquityRow, layer: string): SearchResult {
  const payload: DrawerPayload = {
    kind: 'equity',
    row,
    note: layer,
  };
  return {
    id: `eq-${row.code}-${layer}`,
    kind: 'equity',
    title: row.name,
    sub: `${row.code} · ${layer}${row.sector ? ` · ${row.sector}` : row.app ? ` · ${row.app}` : ''}`,
    keywords: `${row.name}${row.code}${row.sector ?? ''}${row.app ?? ''}${row.metal ?? ''}`,
    payload,
  };
}

function evidencePayload(
  id: string,
  title: string,
  detail: string,
  source: string,
  state: 'C' | 'S',
): DrawerPayload {
  return { kind: 'evidence', title, state, detail, source, id };
}

function matchesPreset(row: LiveEquityRow, preset: SearchPreset): boolean {
  if (preset === 'drawdown') return isNum(row.dd_hi52_pct) && row.dd_hi52_pct! < -40;
  if (preset === 'lowpe') return isNum(row.pe_ttm) && row.pe_ttm! > 0 && row.pe_ttm! <= 35;
  if (preset === 'gainers') return isNum(row.chg_pct) && row.chg_pct! > 3;
  if (preset === 'losers') return isNum(row.chg_pct) && row.chg_pct! < -4;
  return isNum(row.w3_pos_pct) && row.w3_pos_pct! < 25;
}

/** 跨四层真实数据检索索引；每次数据变化重建，不做任何 mock 填充 */
export function useGlobalSearch({ snapshot, ledger, boards }: Inputs) {
  const index = useMemo<SearchResult[]>(() => {
    const out: SearchResult[] = [];
    const s = snapshot;
    if (s) {
      s.indices.forEach((r) => out.push(equityResult(r, '宽基指数')));
      s.etf_proxy.forEach((r) => out.push(equityResult(r, '宽基 ETF 代理')));
      s.futures?.forEach((r) => out.push(equityResult(r, '股指期货主连')));
      s.etfs.forEach((r) => out.push(equityResult(r, 'L2 板块 ETF')));
      s.stocks.forEach((r) => out.push(equityResult(r, 'L2 半导体')));
      s.l3.stocks.forEach((r) => out.push(equityResult(r, 'L3 AI 应用')));
      s.l3.etfs.forEach((r) => out.push(equityResult(r, 'L3 主题 ETF')));
      s.metal.stocks.forEach((r) => out.push(equityResult(r, '上游小金属')));
      s.metal.etfs.forEach((r) => out.push(equityResult(r, '小金属 ETF')));
      s.l3.apps.forEach((a) => {
        out.push({
          id: `app-${a.name}`,
          kind: 'app',
          title: a.name,
          sub: `L3 应用 · ${a.stock_codes.length} 只个股 / ${a.etf_codes.length} 只 ETF`,
          keywords: a.name,
          payload: evidencePayload(`app-${a.name}`, a.name, 'L3 AI 应用主题编排观察池，结构一致 ≠ 数据齐备。', '[L] 快照 l3.apps', 'S'),
          action: 'l3',
          target: a.name,
        });
      });
      s.metal.metals.forEach((m) => {
        const group = s.metal.by_metal_stocks.find((_, i) => s.metal.metals[i] === m) ?? [];
        out.push({
          id: `metal-${m}`,
          kind: 'metal',
          title: m,
          sub: `上游小金属 · ${group.length} 只在册标的`,
          keywords: `${m}${group.map((r) => r.name).join('')}`,
          payload: evidencePayload(`metal-${m}`, `上游小金属 · ${m}`, `按半导体实际用途归类的 ${m} 价值链标的，非账本观测。`, '[S] ref_boards.json#universes.metal', 'S'),
          action: 'metal',
          target: m,
        });
      });
    }
    boards?.l2_boards.forEach((b, i) => {
      const name = b.title.split('：')[0].split(' / ')[0];
      out.push({
        id: `sector-${i}`,
        kind: 'sector',
        title: name,
        sub: b.title.slice(0, 46),
        keywords: `${name}${b.title}${b.sub}`,
        payload: evidencePayload(`sector-${i}`, b.title, b.sub, '[S] ref_boards.json#l2_boards', 'S'),
        action: 'l2',
        target: name,
      });
    });
    boards?.catalysts.forEach((c) => {
      out.push({
        id: `cal-${c.id}`,
        kind: 'catalyst',
        title: c.title,
        sub: `${c.window} · ${c.sector} · [${c.grade}]`,
        keywords: `${c.title}${c.sector}${c.detail}`,
        payload: { kind: 'catalyst', item: c },
        action: 'l2',
        target: c.sector,
      });
    });
    ledger?.l1.forEach((o) => {
      out.push({
        id: `l1-${o.id}`,
        kind: 'l1',
        title: o.entity,
        sub: `${o.value_display} · ${o.period} · ${o.published_at}`,
        keywords: `${o.entity}${o.title}${o.remark}${o.evidence_id}`,
        payload: evidencePayload(o.id, o.title, o.remark, o.source, 'C'),
        action: 'chain',
      });
    });
    return out;
  }, [snapshot, ledger, boards]);

  function search(query: string, preset: SearchPreset | null): SearchResult[] {
    const pool = preset
      ? index.filter(
          (r) =>
            r.kind === 'equity' &&
            r.payload.kind === 'equity' &&
            matchesPreset(r.payload.row, preset),
        )
      : index;
    const q = query.trim().toLowerCase();
    const hits = pool.filter((r) => !q || r.keywords.toLowerCase().includes(q));
    const kindWeight: Record<SearchKind, number> = {
      equity: 0, sector: 1, l1: 2, catalyst: 3, app: 4, metal: 5,
    };
    return hits
      .sort((a, b) => {
        if (q) {
          const aStart = a.title.toLowerCase().startsWith(q) ? 0 : 1;
          const bStart = b.title.toLowerCase().startsWith(q) ? 0 : 1;
          if (aStart !== bStart) return aStart - bStart;
        }
        return kindWeight[a.kind] - kindWeight[b.kind];
      })
      .slice(0, 40);
  }

  return { index, search };
}
