export interface AccountProfile {
  capitalYuan: number;
  riskPerTradePct: number;
  enabledBoards: { main: boolean; chinext: boolean; star: boolean; bse: boolean };
  peakCapitalYuan?: number | null;
}

export function computeAccountDrawdown(profile?: AccountProfile | null): {
  drawdownPct: number;
  triggered: boolean;
  peakCapitalYuan: number;
} | null {
  const peak = profile?.peakCapitalYuan;
  const cur = profile?.capitalYuan;
  if (peak == null || cur == null || !Number.isFinite(peak) || peak <= 0 || !Number.isFinite(cur) || cur < 0) {
    return null;
  }
  const drawdownPct = cur >= peak ? 0 : (cur - peak) / peak * 100;
  return { drawdownPct, triggered: drawdownPct <= -20, peakCapitalYuan: peak };
}

type Board = keyof AccountProfile['enabledBoards'];
export const boardLabels: Record<Board, string> = {
  main: '主板', chinext: '创业板', star: '科创板', bse: '北交所',
};
export const boards = Object.keys(boardLabels) as Board[];

export function boardOfCode(code: string): Board {
  if (/^68[89]/.test(code)) return 'star';
  if (/^30[01]/.test(code)) return 'chinext';
  if (/^(8|4|92)/.test(code)) return 'bse';
  return 'main';
}

export function fallbackEtfForSector(sector: string) {
  if (sector.includes('光模块')) return '515880 通信ETF';
  if (/国产AI芯片|先进封装|光刻胶|电子特气|HBM/.test(sector)) return '512480 半导体ETF / 588200 科创芯片ETF';
  if (sector.includes('小金属')) return '512400 有色金属ETF';
  if (sector.includes('电子布')) return '515880 / 512480';
  return '588000 科创50ETF';
}

interface Signal {
  code: string;
  sector: string;
  last: number | null;
  stop_price: number | null;
  atr14_pct?: number | null;
}

export function sizeSignalForAccount(item: Signal, profile: AccountProfile) {
  const { last, stop_price } = item;
  const board = boardOfCode(item.code);
  const stopDistPct = last && stop_price && stop_price < last ? (last - stop_price) / last * 100 : 0;
  const atr2Pct = 2 * (item.atr14_pct ?? 5);
  // 跳空时止损价不保证成交，按两种距离中较大者估算。
  const estLossPct = Math.max(stopDistPct, atr2Pct);
  const maxAmount = estLossPct > 0 ? profile.capitalYuan * (profile.riskPerTradePct / 100) / (estLossPct / 100) : 0;
  const minLot = board === 'star' ? 200 : 100;
  const minOrderYuan = last ? last * minLot : 0;
  const shares = last && last > 0 ? Math.floor(maxAmount / last / minLot) * minLot : 0;
  const amount = shares * (last ?? 0);
  const estWorstLossYuan = amount * (estLossPct / 100);
  const status = !profile.enabledBoards[board] ? 'no_permission' : shares === 0 ? 'insufficient_budget' : 'buyable';
  return { board, stopDistPct, atr2Pct, estLossPct, maxAmount, minLot, minOrderYuan, shares,
    amount, estWorstLossYuan, status, fallbackEtf: fallbackEtfForSector(item.sector) } as const;
}

export interface PersonalTradeLogItem {
  id: string;
  signalDate: string;
  code: string;
  name: string;
  systemAction: string;
  myAction: 'followed' | 'skipped' | 'partial' | 'manual_exit';
  plannedPrice?: number | null;
  fillPrice: number | null;
  shares: number | null;
  deviationReason: string;
  createdAt: string;
}

export const actionLabels = {
  followed: '跟随', skipped: '跳过', partial: '部分执行', manual_exit: '手动退出',
};

const profileKey = 'c2c.personal.account.v1';
const logsKey = 'c2c.personal.trades.v1';

function read(key: string) {
  try {
    return typeof window === 'undefined' ? null : JSON.parse(window.localStorage.getItem(key) ?? 'null');
  } catch { return null; }
}

function save(key: string, value: unknown): boolean {
  try {
    if (typeof window === 'undefined') return false;
    window.localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch { return false; }
}

export function loadAccountProfile(): AccountProfile {
  const p = read(profileKey);
  if (Number.isFinite(p?.capitalYuan) && p.capitalYuan >= 0 &&
      Number.isFinite(p.riskPerTradePct) && p.riskPerTradePct >= 0 && p.riskPerTradePct <= 100 &&
      boards.every(b => typeof p.enabledBoards?.[b] === 'boolean')) {
    const peak = typeof p.peakCapitalYuan === 'number' && Number.isFinite(p.peakCapitalYuan) && p.peakCapitalYuan > 0
      ? p.peakCapitalYuan : undefined;
    return peak != null ? { ...p, peakCapitalYuan: peak } : p;
  }
  return { capitalYuan: 100000, riskPerTradePct: 1, enabledBoards: { main: true, chinext: true, star: false, bse: false } };
}

export function loadTradeLogs(): PersonalTradeLogItem[] {
  const rows = read(logsKey);
  return Array.isArray(rows) ? rows.filter(row =>
    ['id', 'signalDate', 'code', 'name', 'systemAction', 'deviationReason', 'createdAt'].every(k => typeof row?.[k] === 'string') &&
    Object.keys(actionLabels).includes(row.myAction) &&
    (row.fillPrice === null || Number.isFinite(row.fillPrice)) &&
    (row.shares === null || Number.isInteger(row.shares)))
    .map(row => ({ ...row, plannedPrice: Number.isFinite(row.plannedPrice) ? row.plannedPrice : null })) : [];
}

export const saveAccountProfile = (profile: AccountProfile) => save(profileKey, profile);
export const saveTradeLogs = (logs: PersonalTradeLogItem[]) => save(logsKey, logs);

export function computeExecutionDeviation(
  plannedPrice: number | null | undefined, fillPrice: number | null | undefined,
): number | null {
  if (plannedPrice == null || fillPrice == null || plannedPrice <= 0 || fillPrice <= 0) return null;
  const pct = (fillPrice - plannedPrice) / plannedPrice * 100;
  return Number.isFinite(pct) ? pct : null;
}

export function summarizeTradeDeviations(logs: PersonalTradeLogItem[]) {
  let count = 0;
  let totalPct = 0;
  let totalImpactYuan: number | null = null;
  for (const { plannedPrice, fillPrice, shares } of logs) {
    if (plannedPrice == null || fillPrice == null) continue;
    const deviation = computeExecutionDeviation(plannedPrice, fillPrice);
    if (deviation == null) continue;
    count++;
    totalPct += deviation;
    if (shares != null && Number.isInteger(shares) && shares > 0) {
      totalImpactYuan = (totalImpactYuan ?? 0) + (fillPrice - plannedPrice) * shares;
    }
  }
  return { count, avgDevPct: count ? totalPct / count : null, totalImpactYuan };
}

function csvCell(value: string | number | null) {
  const text = String(value ?? '');
  return /[",\r\n]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
}

export function buildTradeLogCsv(logs: PersonalTradeLogItem[]) {
  const header = '信号日,代码,名称,系统建议,我的操作,成交价,股数,没照做的原因,计划参考价,执行偏差%';
  const rows = logs.map(row => [row.signalDate, row.code, row.name, row.systemAction, actionLabels[row.myAction],
    row.fillPrice, row.shares, row.deviationReason, row.plannedPrice ?? null,
    computeExecutionDeviation(row.plannedPrice, row.fillPrice)?.toFixed(2) ?? null].map(csvCell).join(','));
  return '\uFEFF' + [header, ...rows].join('\r\n');
}

function isValidTradeLogRow(row: unknown): row is PersonalTradeLogItem {
  if (!row || typeof row !== 'object') return false;
  const r = row as Record<string, unknown>;
  return ['id', 'signalDate', 'code', 'name', 'systemAction', 'deviationReason', 'createdAt'].every(k => typeof r[k] === 'string')
    && typeof r.myAction === 'string' && Object.keys(actionLabels).includes(r.myAction)
    && (r.fillPrice === null || (typeof r.fillPrice === 'number' && Number.isFinite(r.fillPrice)))
    && (r.shares === null || (typeof r.shares === 'number' && Number.isInteger(r.shares)));
}

export function exportTradeLogsJson(logs: PersonalTradeLogItem[]): string {
  return JSON.stringify({ schema: 'c2c.personal.trades.v1', exportedAt: new Date().toISOString(), logs }, null, 2);
}

export function parseTradeLogsBackup(raw: string): PersonalTradeLogItem[] | null {
  try {
    const parsed = JSON.parse(raw) as unknown;
    const rows = Array.isArray(parsed) ? parsed : (parsed && typeof parsed === 'object' && Array.isArray((parsed as { logs?: unknown }).logs) ? (parsed as { logs: unknown[] }).logs : null);
    if (!rows) return null;
    return rows.filter(isValidTradeLogRow).map(row => ({
      ...row,
      plannedPrice: typeof row.plannedPrice === 'number' && Number.isFinite(row.plannedPrice) ? row.plannedPrice : null,
    }));
  } catch {
    return null;
  }
}

export function mergeTradeLogs(existing: PersonalTradeLogItem[], incoming: PersonalTradeLogItem[]): PersonalTradeLogItem[] {
  const seen = new Set(existing.map(x => x.id));
  const merged = [...existing];
  for (const row of incoming) {
    if (!seen.has(row.id)) {
      merged.push(row);
      seen.add(row.id);
    }
  }
  return merged.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}
