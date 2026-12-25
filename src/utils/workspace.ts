import type { DecisionTab } from '../components/sections/DecisionDeskSection';
import type { WorkspaceId } from '../types/c2c';

export const workspaceTabs: Record<WorkspaceId, readonly DecisionTab[]> = {
  action: [5],
  radar: [1],
  explorer: [2, 3],
  lab: [4, 6],
};
