import { useCallback, useLayoutEffect, useState } from 'react';

export type ThemeName = 'light' | 'dark';
const STORAGE_KEY = 'c2c-terminal-theme';

export function useTheme() {
  const [theme, setTheme] = useState<ThemeName>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved === 'light' || saved === 'dark') return saved;
    } catch {
      // 隐私模式下 localStorage 不可用，回落到默认暗黑交易台
    }
    return 'dark';
  });

  useLayoutEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('dark', theme === 'dark');
    root.dataset.theme = theme;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', getComputedStyle(root).getPropertyValue('--bg').trim());
    try {
      localStorage.setItem(STORAGE_KEY, theme);
    } catch {
      // 忽略存储失败
    }
  }, [theme]);

  const toggleTheme = useCallback(() => {
    setTheme((t) => (t === 'light' ? 'dark' : 'light'));
  }, []);

  return { theme, setTheme, toggleTheme };
}
