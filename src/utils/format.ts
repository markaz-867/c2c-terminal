/** 缺失值统一呈现，绝不回落为 0 */
export const NA = '—';

export function isNum(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

/** 通用数值：null / undefined / NaN 一律 '—' */
export function fmtNum(v: number | null | undefined, digits = 2): string {
  return isNum(v) ? v.toFixed(digits) : NA;
}

/** 百分比；showSign 时正数带 + 号。digits=1 用于 YTD / 近60日 / 距52周高 三列 */
export function fmtPct(v: number | null | undefined, digits = 2, showSign = true): string {
  if (!isNum(v)) return NA;
  const body = v.toFixed(digits);
  return showSign && v > 0 ? `+${body}%` : `${body}%`;
}

/** 带符号数值（不带 %），用于 Δ 徽标 */
export function fmtDelta(v: number | null | undefined, digits = 2): string {
  if (!isNum(v)) return NA;
  const body = v.toFixed(digits);
  return v > 0 ? `+${body}` : body;
}

export function fmtPrice(v: number | null | undefined): string {
  return fmtNum(v, 2);
}

/** 三列错位硬断言列：YTD / 近60日 / 距52周高 固定 1 位小数 */
export function fmtKeyPct(v: number | null | undefined): string {
  return fmtPct(v, 1, false);
}

export type Tone = 'up' | 'down' | 'flat';

/** A 股口径：涨=红，跌=绿 */
export function toneOf(v: number | null | undefined): Tone {
  if (!isNum(v) || v === 0) return 'flat';
  return v > 0 ? 'up' : 'down';
}

export function toneClass(v: number | null | undefined): string {
  const t = toneOf(v);
  return t === 'up' ? 'text-up' : t === 'down' ? 'text-down' : 'text-flat';
}

/** 涨跌色 + 等宽数字，表格数字单元格统一使用 */
export function numClass(v: number | null | undefined, extra = ''): string {
  return `num ${toneClass(v)} ${extra}`.trim();
}

export function shortDate(iso: string): string {
  return iso.length >= 10 ? iso.slice(5) : iso;
}

/** 52 周价格带上的相对位置（0-100），越界时夹紧 */
export function bandPosition(value: number, lo: number, hi: number): number {
  if (!isNum(value)) return 0;
  if (!isNum(lo) || !isNum(hi) || hi <= lo) return 0;
  return Math.max(0, Math.min(100, ((value - lo) / (hi - lo)) * 100));
}

/** 仅清理展示文字，保留源数据及普通标点。 */
export function stripUiEmoji(text: string | null | undefined): string {
  return (text ?? '')
    .replace(/[\u{1F300}-\u{1FAFF}\u2600-\u27BF\uFE0F\u200D\u20E3\p{Emoji_Presentation}]/gu, '')
    .replace(/\s+/g, ' ').trim();
}

/** 只翻译展示文案，保留原始数据键供筛选、统计使用。 */
export function signalText(text: string | null | undefined): string {
  return stripUiEmoji(text)
    .replace(/full_4d/g, '完整四维评分')
    .replace(/price_only_3d/g, '仅量价三维（回填）')
    .replace(/horizons_by_mode/g, '各评分口径下的分期收益')
    .replace(/next_open/g, '次日开盘价成交')
    .replace(/(?:signals\/)?history\.jsonl/g, '历史信号账本')
    .replace(/(?:signals\/)?alert_ledger\.jsonl/g, '预警跟踪账本');
}
