export interface AccountProfile {
  capitalYuan: number;
  riskPerTradePct: number;
  enabledBoards: { main: boolean; chinext: boolean; star: boolean; bse: boolean };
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
      boards.every(b => typeof p.enabledBoards?.[b] === 'boolean')) return p;
  return { capitalYuan: 100000, riskPerTradePct: 1, enabledBoards: { main: true, chinext: true, star: false, bse: false } };
}

export function loadTradeLogs(): PersonalTradeLogItem[] {
  const rows = read(logsKey);
  return Array.isArray(rows) ? rows.filter(row =>
    ['id', 'signalDate', 'code', 'name', 'systemAction', 'deviationReason', 'createdAt'].every(k => typeof row?.[k] === 'string') &&
    Object.keys(actionLabels).includes(row.myAction) &&
    (row.fillPrice === null || Number.isFinite(row.fillPrice)) &&
    (row.shares === null || Number.isInteger(row.shares))) : [];
}

export const saveAccountProfile = (profile: AccountProfile) => save(profileKey, profile);
export const saveTradeLogs = (logs: PersonalTradeLogItem[]) => save(logsKey, logs);

function csvCell(value: string | number | null) {
  const text = String(value ?? '');
  return /[",\r\n]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
}

export function buildTradeLogCsv(logs: PersonalTradeLogItem[]) {
  const header = '信号日,代码,名称,系统建议,我的操作,成交价,股数,没照做的原因';
  const rows = logs.map(row => [row.signalDate, row.code, row.name, row.systemAction, actionLabels[row.myAction],
    row.fillPrice, row.shares, row.deviationReason].map(csvCell).join(','));
  return '\uFEFF' + [header, ...rows].join('\r\n');
}
