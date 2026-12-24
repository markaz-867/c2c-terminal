import type { PhysicalAiStock } from '../types/c2c';

export function filterPhysicalAiStocks(stocks: readonly PhysicalAiStock[], subchain: string | null) {
  return subchain === null ? stocks : stocks.filter(stock => stock.subchain === subchain);
}

export function isPhysicalAiCrowded(crowdPct: number | null): boolean {
  return crowdPct !== null && crowdPct >= 90;
}
