import type { SemiEquipStock } from '../types/c2c';
import { fmtPct } from './format';

export function filterSemiEquipStocks(stocks: readonly SemiEquipStock[], subchain: string | null) {
  return subchain === null ? stocks : stocks.filter(stock => stock.subchain === subchain);
}

export function isSemiEquipCrowded(crowdPct: number | null): boolean {
  return crowdPct !== null && crowdPct >= 90;
}

export function formatSpreadPct(v: number | null | undefined): string {
  return fmtPct(v);
}
