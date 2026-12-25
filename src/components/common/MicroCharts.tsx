import { fmtPct, fmtPrice, isNum, NA } from '../../utils/format';

interface SparkProps {
  series?: number[] | null;
  width?: number;
  height?: number;
  className?: string;
}

export function MiniSparkline({ series, width = 68, height = 22, className }: SparkProps) {
  // ret20_series 为小数收益率，从期初净值 1 开始。
  const values = [1];
  for (const r of series ?? []) {
    if (!isNum(r) || r < -1) continue;
    const next = values[values.length - 1] * (1 + r);
    if (isNum(next)) values.push(next);
  }
  if (values.length < 3) return <span className="text-ink-3">{NA}</span>;
  const min = Math.min(...values);
  const span = Math.max(...values) - min;
  const last = values.length - 1;
  const y = (v: number) => span ? height - 3 - (v - min) / span * (height - 6) : height / 2;
  const points = values.map((v, i) => `${2 + (width - 5) * i / last},${y(v)}`).join(' ');
  const color = values[last] >= 1 ? 'var(--up)' : 'var(--down)';
  return <svg width={width} height={height} className={className} aria-hidden="true" fill={color}>
    <polygon points={`2,${height} ${points} ${width - 3},${height}`} opacity="0.14" />
    <polyline points={points} fill="none" stroke={color} strokeWidth={1.5} strokeLinejoin="round" />
    <circle cx={width - 3} cy={y(values[last])} r={2.2} />
  </svg>;
}

type Price = number | null;
type GaugeProps = { stopPrice: Price; current: Price; high: Price } & (
  | { mode: 'entry'; low: Price }
  | { mode: 'holding'; entryPrice: Price }
);
const valid = (p: Price): p is number => isNum(p) && p > 0;
const price = (p: Price) => valid(p) ? '¥' + fmtPrice(p) : NA;

export function PriceGaugeBar(props: GaugeProps) {
  const { stopPrice, high, current } = props;
  const start = props.mode === 'entry' ? props.low : props.entryPrice;
  const values = [stopPrice, start, high, current].filter(valid);
  const min = Math.min(...values);
  const span = Math.max(...values) - min;
  const x = (p: number) => (span ? 8 + 84 * ((p - min) / span) : 50) + '%';
  const cushion = valid(stopPrice) && valid(current) ? (current - stopPrice) / current * 100 : null;
  const tone = cushion == null ? 'text-ink-3' : cushion > 8 ? 'text-emerald-600 dark:text-emerald-400'
    : cushion >= 3 ? 'text-amber' : 'text-red-500';
  return <div className="num my-2 rounded-lg bg-surface-2 px-3 py-2 text-[11px] text-ink-2">
    <div className="flex flex-wrap justify-between gap-1">
      <span className="text-red-500">止损 {price(stopPrice)}</span>
      <b className={tone}>{props.mode === 'entry' ? '距止损' : '安全垫'} {fmtPct(cushion, 1)}</b>
    </div>
    <svg width="100%" height="24" aria-hidden="true">
      <rect y="10" width="100%" height="4" rx="2" className="fill-current text-ink-3" opacity=".25" />
      {props.mode === 'entry' && valid(start) && valid(high) && high >= start &&
        <rect x={x(start)} width={(span ? 84 * ((high - start) / span) : 0) + '%'} y="7" height="10" rx="3" className="fill-blue-500" opacity=".45" />}
      {props.mode === 'holding' && valid(start) && <line x1={x(start)} x2={x(start)} y1="9" y2="21" stroke="currentColor" strokeWidth="2" />}
      {props.mode === 'holding' && valid(high) && <line x1={x(high)} x2={x(high)} y1="3" y2="14" stroke="currentColor" strokeWidth="2" />}
      {valid(stopPrice) && <line x1={x(stopPrice)} x2={x(stopPrice)} y1="2" y2="22" className="stroke-red-500" strokeWidth="2" />}
      {valid(current) && <circle cx={x(current)} cy="12" r="5" className="fill-current text-accent stroke-white" strokeWidth="1.5" />}
    </svg>
    <div className="flex flex-wrap justify-between gap-1">
      {props.mode === 'entry' ? <><span>参考区间 {price(start)}–{price(high)}</span><span>基准 {price(current)}</span></>
        : <><span>入场 {price(start)}</span><span>现价 {price(current)}</span><span>买入后最高 {price(high)}</span></>}
    </div>
  </div>;
}
