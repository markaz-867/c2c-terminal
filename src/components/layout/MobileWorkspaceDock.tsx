import { Compass, FlaskConical, Search, Zap } from 'lucide-react';
import type { WorkspaceId } from '../../types/c2c';

export interface WorkspaceNavProps {
  workspace: WorkspaceId;
  onWorkspace: (ws: WorkspaceId) => void;
  newAlertCount?: number;
  pendingReviewCount?: number;
}

const items = [
  { id: 'action', icon: Zap, label: '今日交易台', short: '今日' },
  { id: 'radar', icon: Compass, label: '行业与地缘', short: '雷达' },
  { id: 'explorer', icon: Search, label: '选股与全市场', short: '选股' },
  { id: 'lab', icon: FlaskConical, label: '实验室', short: '实验室' },
] as const;

export function WorkspaceButtons({
  workspace, onWorkspace, newAlertCount = 0, pendingReviewCount = 0, mobile = false,
}: WorkspaceNavProps & { mobile?: boolean }) {
  return items.map(({ id, icon: Icon, label, short }) => {
    const active = workspace === id;
    return (
      <button
        type="button"
        key={id}
        aria-current={active ? 'page' : undefined}
        onClick={() => onWorkspace(id)}
        className={`relative flex items-center justify-center font-semibold transition-colors ${mobile
          ? 'h-14 flex-col gap-1 rounded-xl text-[11px]'
          : 'h-8 gap-2 rounded-full px-4 text-xs'} ${active
          ? 'bg-surface-2 text-accent ring-1 ring-inset ring-line'
          : 'text-ink-2 hover:bg-surface-2 hover:text-ink'}`}
      >
        <Icon strokeWidth={1.75} size={mobile ? 16 : 15} aria-hidden />
        {mobile ? short : label}
        {id === 'action' && newAlertCount > 0 && (
          <span className={`num rounded-full bg-red-600 px-1.5 text-[10px] leading-4 text-white ${mobile ? 'absolute left-[56%] top-1' : ''}`}>
            <span className="sr-only">新预警</span>{newAlertCount}
          </span>
        )}
        {id === 'action' && pendingReviewCount > 0 && !mobile && (
          <span className="num text-[10px] text-amber">待审 {pendingReviewCount}</span>
        )}
      </button>
    );
  });
}

export function MobileWorkspaceDock(props: WorkspaceNavProps) {
  return (
    <nav aria-label="移动工作台" className="terminal-glass fixed inset-x-0 bottom-0 z-40 grid grid-cols-4 gap-1 border-t border-line p-1 pb-[max(4px,env(safe-area-inset-bottom))] md:hidden">
      <WorkspaceButtons {...props} mobile />
    </nav>
  );
}
