export interface ChartTheme {
  text: string;
  text2: string;
  axis: string;
  split: string;
  surface: string;
  accent: string;
  slate: string;
  purple: string;
  up: string;
  down: string;
  amber: string;
}

/** Canvas 无法读 CSS 变量，图表配色随主题显式切换 */
export function getChartTheme(theme: 'light' | 'dark'): ChartTheme {
  if (theme === 'dark') {
    return {
      text: '#F1F5F9',
      text2: '#94A3B8',
      axis: '#243045',
      split: '#1E293B',
      surface: '#121824',
      accent: '#3B82F6',
      slate: '#38BDF8',
      purple: '#A78BFA',
      up: '#F43F5E',
      down: '#10B981',
      amber: '#F59E0B',
    };
  }
  return {
    text: '#111827',
    text2: '#4B5563',
    axis: '#CBD5E1',
    split: '#E2E8F0',
    surface: '#FFFFFF',
    accent: '#185FA5',
    slate: '#3E6E8C',
    purple: '#7C3AED',
    up: '#D7263D',
    down: '#1B7F4B',
    amber: '#B8791B',
  };
}
