import { useEffect, useMemo } from 'react';
import type { DrawerPayload, SnapshotData } from '../../types/c2c';
import type { ThemeName } from '../../hooks/useTheme';
import { useEChart } from '../../hooks/useEChart';
import { getChartTheme } from '../../utils/chartTheme';
import { METAL_NAMES, METAL_VALUE_CHAIN } from '../../utils/visuals';
import { PoolLiveChart } from './PoolLiveChart';
import type { ECOption } from './echartsSetup';

interface Props { modIndex: number; snapshot: SnapshotData; theme: ThemeName; onOpen: (payload: DrawerPayload) => void }
const metals = [...METAL_NAMES];
const stages = [...METAL_VALUE_CHAIN];
const matrix: Array<Array<'green' | 'amber' | 'red'>> = metals.map((_, i) => [i < 5 ? 'green' : 'amber', i < 4 ? 'amber' : 'red', i < 2 ? 'amber' : 'red', 'red']);
const matrixLabel = { green: '资源/加工主导', amber: '中低端突破·高端攻坚', red: '高端近乎空白' } as const;
const events = ['2023-08 · 镓锗出口许可生效', '2024-09 / 12 · 锑管制、对美原则不予许可', '2025-11-09 · 民用管制暂停至 2026-11-27', '2026-07-01 · 日本两大 WF₆ 厂永久停产，约 25% 全球产能', '2026-11-27 · 暂停到期与业绩兑现', '2027+ · 新产能爬坡'];
const gapBars = [['钽', '缺口约681吨/半年 +158%', 96], ['铪', '缺口约70吨/缺口率>30%', 86], ['磷化铟', '缺口>70%，需求260–300万片 vs 产能75万片', 82], ['镓', '缺口>270吨', 72], ['锗', '中国以外缺口177吨', 64], ['锡', '缺口0.5–0.9万吨', 48]] as const;
const layerBars = [['客户认证周期', '半导体材料 12–24 月 · 特气 12–18 月 · 先进靶材 18–24 月', 92], ['超高纯提纯', '6N 镓锗 & 5N HfO₂', 88], ['晶粒织构控制', '钽靶材 / AlScN', 78], ['资源伴生度', '氧化铝 20 万吨产 1 吨镓 · 锆铪 50:1', 70]] as const;
const paths = [['路径 A · 管制延续', '镓锗锑民用禁令恢复', '海内外价差维持，国产替代被迫加速'], ['路径 B · 管制放松', '暂停期再延长', '价差收敛，海外份额承压但原料成本下降'], ['路径 C · 技术替代', '新架构改变单位用量', '钌互连、氧化镓/金刚石功率器件等重构需求']];
const calendar = [['2026-11-27', '镓锗锑民用管制暂停到期', '已过待核销'], ['2026H2', '首条 140 吨/年锆铪分离产线', '预期'], ['2027', '中船特气 1000 吨 WF₆ 与缅甸锡矿复产', '预期'], ['2028', 'Perpetua Stibnite 锑项目', '预期']];
const metalPoints: Array<{ name: string; value: [number, number] }> = [
  { name: '镓', value: [4.6, 4.7] }, { name: '锗', value: [4.2, 4.4] }, { name: '铟', value: [4.5, 4.1] },
  { name: '铪', value: [4.8, 4.5] }, { name: '钽', value: [4.1, 4.8] }, { name: '钨', value: [3.4, 3.8] },
  { name: '钼', value: [3.0, 3.3] }, { name: '锡', value: [3.5, 3.1] }, { name: '锑', value: [3.2, 3.6] },
  { name: '钪', value: [2.7, 3.9] }, { name: '钌', value: [2.5, 4.3] }, { name: '银', value: [2.1, 2.6] },
];
const coreMetals = new Set(['镓', '锗', '铟', '铪', '钽']);

function evidence(title: string, detail: string, onOpen: Props['onOpen']) { onOpen({ kind: 'evidence', title, state: 'S', grade: 'I', detail, source: 'ref_boards.json · 上游小金属（2026-12-01 研究快照）', id: `上游小金属 · ${title}` }); }

function MetalQuadrantChart({ theme, onOpen }: { theme: ThemeName; onOpen: Props['onOpen'] }) {
  const t = getChartTheme(theme);
  const option = useMemo<ECOption>(() => ({ grid: { left: 42, right: 24, top: 28, bottom: 48 }, tooltip: { trigger: 'item', backgroundColor: t.surface, borderColor: t.axis, textStyle: { color: t.text, fontSize: 11 } }, xAxis: { type: 'value', min: 1, max: 5, name: '供给刚性 / 伴生程度', nameLocation: 'middle', nameGap: 26, nameTextStyle: { color: t.text2, fontSize: 10 }, axisLabel: { color: t.text2, fontSize: 10 }, axisLine: { lineStyle: { color: t.axis } }, splitLine: { lineStyle: { color: t.split } } }, yAxis: { type: 'value', min: 1, max: 5, name: '应用不可替代性', nameTextStyle: { color: t.text2, fontSize: 10 }, axisLabel: { color: t.text2, fontSize: 10 }, axisLine: { lineStyle: { color: t.axis } }, splitLine: { lineStyle: { color: t.split } } }, series: [{ type: 'scatter', symbolSize: 18, label: { show: true, position: 'top', distance: 4, formatter: '{b}', color: t.text, fontSize: 10 }, data: metalPoints.map((point) => ({ ...point, itemStyle: { color: coreMetals.has(point.name) ? t.up : t.accent } })) }] }), [t]);
  const { ref, chartRef } = useEChart(option);
  useEffect(() => {
    const fn = (p: { data?: unknown }) => { const data = p.data as { name?: string } | null | undefined; if (data?.name) evidence(data.name, `${data.name}：供给弹性与半导体应用刚性均为 [S] 定性位置，非量化评分。`, onOpen); };
    const chart = chartRef.current;
    chart?.on('click', fn);
    return () => { chart?.off('click', fn); };
  }, [chartRef, onOpen]);
  return <div ref={ref} className="h-[300px] w-full" role="img" aria-label="上游小金属供给刚性应用刚性象限" />;
}

export function SmallMetalVisuals({ modIndex, snapshot, theme, onOpen }: Props) {
  const t = getChartTheme(theme);
  if (modIndex === 0) return <div className="overflow-x-auto rounded border border-line p-2"><div className="mb-2 text-[10px] text-ink-3">[S] 定性位置（2026-12-01 研究快照）· 色块为定性刻度，非精确市占率</div><table className="w-full min-w-[650px] border-collapse text-[10px]"><thead><tr><th className="border border-line p-1 text-left">金属</th>{stages.map((s) => <th key={s} className="border border-line p-1">{s}</th>)}</tr></thead><tbody>{metals.map((m, i) => <tr key={m}><th className="border border-line p-1 text-left">{m}</th>{matrix[i].map((kind, j) => <td key={j}><button type="button" onClick={() => evidence(`${m} · ${stages[j]}`, `${m} × ${stages[j]}：${matrixLabel[kind]}。原文说明：资源端通红转绿，越往器件端越红；本格为定性位置。`, onOpen)} className="h-8 w-full border border-bg p-1 text-[9px]" style={{ backgroundColor: kind === 'green' ? '#1B7F4B' : kind === 'amber' ? '#B8791B' : '#D7263D', color: '#fff' }}>{matrixLabel[kind]}</button></td>)}</tr>)}</tbody></table></div>;
  if (modIndex === 1) return <div className="grid gap-2 md:grid-cols-3">{events.map((e) => <button type="button" key={e} onClick={() => evidence(e, e, onOpen)} className="rounded border border-line bg-surface-2/40 p-2.5 text-left hover:border-accent"><div className="num text-[11px] font-semibold text-accent">{e.split(' · ')[0]}</div><div className="mt-1 text-[11px]">{e.split(' · ')[1]}</div></button>)}</div>;
  if (modIndex === 2) return <div><MetalQuadrantChart theme={theme} onOpen={onOpen} /><div className="text-[10px] text-ink-3">[S] 定性象限（2026-12-01 研究快照）· 右上角核心五虎：镓 / 锗 / 铟 / 铪 / 钽</div></div>;
  if (modIndex === 3) return <div className="space-y-2">{[['第一档', '6N高纯镓 >85% · 超高纯锗 >85% · 铟靶材 >78% · WF₆ >65%', 85], ['第二档', '靶材整体 42.7% · 钼靶材 ~22.5% · 钨靶材 ~16.5%', 42.7], ['第三档', '钽靶材原材 <15% · 7nm以下靶材 <10% · 6英寸InP衬底 <5% · 5N电子级HfO₂ ≈0%', 10]].map(([name, text, pct]) => <button type="button" key={String(name)} onClick={() => evidence(String(name), String(text), onOpen)} className="w-full text-left"><div className="mb-1 flex justify-between text-[10px]"><span>{name}</span><span className="text-ink-3">{text}</span></div><div className="h-4 rounded bg-surface-2"><div className="h-full rounded bg-accent" style={{ width: `${Number(pct)}%` }} /></div></button>)}</div>;
  if (modIndex === 4 || modIndex === 5) return <div className="space-y-2">{(modIndex === 4 ? layerBars : gapBars).map(([name, text, pct]) => <button type="button" key={name} onClick={() => evidence(name, text, onOpen)} className="w-full rounded border border-line p-2 text-left hover:border-accent"><div className="flex justify-between gap-2 text-[11px]"><span className="font-semibold">{name}</span><span className="text-ink-2">{text}</span></div><div className="mt-1 h-3 rounded bg-surface-2"><div className="h-full rounded" style={{ width: `${pct}%`, backgroundColor: modIndex === 5 ? t.amber : t.purple }} /></div></button>)}</div>;
  if (modIndex === 6) return <PoolLiveChart title="⑦ A 股标的估值与行情" rows={snapshot.metal.stock_unique} etfs={snapshot.metal.etfs} theme={theme} onOpen={onOpen} />;
  if (modIndex === 7) return <div><div className="mb-2 text-[10px] text-amber">并列呈现、不赋主观概率</div><div className="grid gap-2 md:grid-cols-3">{paths.map(([name, trigger, impact]) => <button type="button" key={name} onClick={() => evidence(name, `触发条件：${trigger}\n影响链路：${impact}`, onOpen)} className="rounded border border-line p-2.5 text-left hover:border-accent"><div className="font-semibold text-[12px]">{name}</div><div className="mt-2 text-[10px] text-ink-3">触发：{trigger}</div><div className="mt-1 text-[10px] text-ink-2">影响：{impact}</div></button>)}</div></div>;
  if (modIndex === 8) return <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-4">{calendar.map(([date, name, status]) => <button type="button" key={date} onClick={() => evidence(`${date} ${name}`, `${name}（${status}）。未来节点为预期，实际走向需以公告/项目进展核验。`, onOpen)} className="rounded border border-line p-2.5 text-left hover:border-accent"><div className="num text-[11px] font-semibold text-accent">{date}</div><div className="mt-1 text-[11px]">{name}</div><div className="mt-2 chip chip-s">{status}</div></button>)}</div>;
  return null;
}
