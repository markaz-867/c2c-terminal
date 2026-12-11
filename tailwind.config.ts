import type { Config } from 'tailwindcss';

export default {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    screens: {
      sm: '640px',
      md: '768px',
      lg: '1024px',
      desk: '1080px',
      xl: '1280px',
      '2xl': '1536px',
    },
    extend: {
      colors: {
        bg: 'var(--bg)',
        surface: 'var(--surface)',
        'surface-2': 'var(--surface-2)',
        ink: 'var(--ink)',
        'ink-2': 'var(--ink-2)',
        'ink-3': 'var(--ink-3)',
        line: 'var(--line)',
        accent: 'var(--accent)',
        slate: 'var(--slate)',
        purple: 'var(--purple)',
        up: 'var(--up)',
        down: 'var(--down)',
        amber: 'var(--amber)',
      },
      fontFamily: {
        serif: ['"Songti SC"', '"Source Han Serif SC"', '"Noto Serif CJK SC"', 'serif'],
        mono: ['ui-monospace', 'Menlo', 'Consolas', 'monospace'],
      },
      boxShadow: {
        card: '0 1px 2px rgba(15,23,42,.05)',
        drawer: '-12px 0 40px rgba(15,23,42,.18)',
      },
    },
  },
  plugins: [],
} satisfies Config;
