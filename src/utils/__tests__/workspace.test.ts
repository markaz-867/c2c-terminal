import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MobileWorkspaceDock, WorkspaceButtons } from '../../components/layout/MobileWorkspaceDock';
import { parseUrlState, syncUrlState } from '../../hooks/useUrlState';
import snapshot from '../../../public/data/snapshots/2026-12-24.json';
import tags from '../../../public/data/static/stock_tags.json';
import { DecisionDeskSection, type DecisionTab } from '../../components/sections/DecisionDeskSection';
import type { SnapshotData, StockTags } from '../../types/c2c';
import { loadAccountProfile } from '../personalAccount';
import { workspaceTabs } from '../workspace';

function mockLocation(url: string) {
  const location = new URL(url);
  vi.stubGlobal('window', {
    location,
    history: { replaceState: (_state: unknown, _title: string, path: string) => {
      location.href = new URL(path, location).href;
    } },
  });
  return location;
}

afterEach(() => vi.unstubAllGlobals());

describe('工作台导航', () => {
  it.each(['', '#ws=', '#ws=other', '#ws=%'])('默认或非法参数 %s 打开今日推送', hash => {
    mockLocation('https://example.test/' + hash);
    expect(parseUrlState().ws).toBe('action');
    expect(workspaceTabs[parseUrlState().ws]).toEqual([5]);
  });

  it.each(['action', 'radar', 'explorer', 'lab'] as const)('在线与单文件往返 %s', ws => {
    for (const url of ['https://example.test/app/?keep=1', 'file:///C2C.html']) {
      const location = mockLocation(url);
      const state = { ws, l2: '上游小金属', l3: 'AI 应用', cmp: 'pc', date: '2026-12-01', code: '123456' };
      syncUrlState(state);
      expect(location.hash.includes('ws=')).toBe(ws !== 'action');
      expect(parseUrlState()).toEqual(state);
    }
  });

  it('Hash 优先，切回今日清理旧工作台参数', () => {
    const location = mockLocation('https://example.test/?ws=lab&keep=1#ws=radar');
    expect(parseUrlState().ws).toBe('radar');
    syncUrlState({ ws: 'action' });
    expect(location.search).toBe('?keep=1');
    expect(parseUrlState().ws).toBe('action');
  });

  it('每个决策页仅属于一个工作台', () => {
    expect(workspaceTabs).toEqual({ action: [5], radar: [1], explorer: [2, 3], lab: [4, 6] });
  });

  it('桌面与移动导航均标记当前入口并显示新预警', () => {
    const props = { workspace: 'radar' as const, onWorkspace: vi.fn(), newAlertCount: 7 };
    for (const component of [MobileWorkspaceDock, WorkspaceButtons]) {
      const markup = renderToStaticMarkup(createElement(component, props));
      expect(markup.match(/<button/g)).toHaveLength(4);
      expect(markup.match(/aria-current="page"/g)).toHaveLength(1);
      expect(markup).toMatch(/aria-current="page"[^]*?<\/svg>(行业与地缘|雷达)/);
      expect(markup).toContain('新预警</span>7');
    }
  });
});

describe('决策台按工作台挂载', () => {
  function renderDesk(allowedTabs?: readonly DecisionTab[]) {
    return renderToStaticMarkup(createElement(DecisionDeskSection, {
      allowedTabs, tab: 1, setTab: vi.fn(), theme: 'dark',
      snapshot: snapshot as unknown as SnapshotData, stockTags: tags as StockTags,
      accountProfile: loadAccountProfile(), alertsLatest: null, alertRules: null,
      quantLab: null, signalAudit: null, dynamicUniverse: null, physicalAiAudit: null,
      intelLatest: null, catalystProposals: null, backtestSummary: null,
      onNavigate: vi.fn(), onOpen: vi.fn(),
    }));
  }

  it('单页隐藏切换条，越界选项回落到今日推送', () => {
    const html = renderDesk(workspaceTabs.action);
    expect(html).toContain('潜力推送数据暂不可用');
    expect(html).not.toContain('赛道择时状态机');
    expect(html).not.toContain('aria-pressed=');
  });

  it('选股与实验室各显示两个入口', () => {
    const explorer = renderDesk(workspaceTabs.explorer);
    const lab = renderDesk(workspaceTabs.lab);
    for (const html of [explorer, lab]) {
      expect(html.match(/aria-pressed=/g)).toHaveLength(2);
      expect(html).not.toContain('潜力推送与跟踪');
    }
    expect(explorer).toContain('风险与相关性矩阵');
    expect(lab).toContain('量化实验室');
  });

  it('未指定允许列表时保留六个入口', () => {
    expect(renderDesk().match(/aria-pressed=/g)).toHaveLength(6);
  });
});
