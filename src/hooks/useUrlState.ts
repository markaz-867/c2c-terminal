/** URL Hash 视图状态：刷新 / 分享链接可还原工作台、日期、对比、激活赛道、抽屉标的 */

import type { WorkspaceId } from '../types/c2c';

export interface UrlViewState {
  ws?: WorkspaceId;
  date?: string;
  cmp?: string;
  l2?: string;
  l3?: string;
  code?: string;
}

function readParams(): URLSearchParams {
  const hash = window.location.hash.startsWith('#') ? window.location.hash.slice(1) : '';
  const hashParams = new URLSearchParams(hash);
  const queryParams = new URLSearchParams(window.location.search);
  queryParams.forEach((value, key) => { if (!hashParams.has(key)) hashParams.set(key, value); });
  return hashParams;
}

export function parseUrlState(): UrlViewState & { ws: WorkspaceId } {
  const p = readParams();
  const ws = p.get('ws');
  const get = (k: string) => {
    const v = p.get(k);
    return v ? decodeURIComponent(v) : undefined;
  };
  return {
    ws: ws === 'radar' || ws === 'explorer' || ws === 'lab' ? ws : 'action',
    date: get('date'),
    cmp: get('cmp'),
    l2: get('l2'),
    l3: get('l3'),
    code: get('code'),
  };
}

export function syncUrlState(state: UrlViewState): void {
  const query = new URLSearchParams(window.location.search);
  const localFile = window.location.protocol === 'file:';
  const p = new URLSearchParams();
  (Object.entries(state) as [keyof UrlViewState, string | undefined][]).forEach(([k, v]) => {
    if (k === 'ws' && v === 'action' && !(localFile && query.has('ws'))) return;
    if (v) p.set(k, encodeURIComponent(v));
  });
  const hash = p.toString();
  try {
    if (localFile) {
      if ((window.location.hash.replace(/^#/, '')) !== hash) {
        window.location.hash = hash;
      }
      return;
    }
    query.delete('code');
    query.delete('ws');
    const search = query.toString();
    const url = `${window.location.pathname}${search ? `?${search}` : ''}${hash ? `#${hash}` : ''}`;
    window.history.replaceState(null, '', url);
  } catch {
    // 某些严格本地沙箱下忽略 history 同步错误
  }
}

export function compareToUrl(cmp: { kind: string; baseDate?: string }): string {
  if (cmp.kind === 'none') return 'none';
  if (cmp.kind === 'prev_close') return 'pc';
  return cmp.baseDate ?? 'pc';
}

export function urlToCompare(value: string | undefined): { kind: 'none' } | { kind: 'prev_close' } | { kind: 'snapshot'; baseDate: string } {
  if (!value || value === 'none') return { kind: 'none' };
  if (value === 'pc') return { kind: 'prev_close' };
  return { kind: 'snapshot', baseDate: value };
}
