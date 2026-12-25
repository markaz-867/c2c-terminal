import { useEffect, useState } from 'react';

export const radarSections = [
  { id: 'sec-decision', label: '状态机与剪刀差' },
  { id: 'sec-chain', label: '四层传导' },
  { id: 'sec-l1', label: 'L1 Capex' },
  { id: 'sec-l2', label: 'L2 八赛道' },
  { id: 'sec-l3', label: 'L3 应用' },
  { id: 'sec-calendar', label: '催化日历' },
  { id: 'sec-macro', label: '宏观趋势' },
];

export function ConductionAxis({ ready, onJump }: { ready: boolean; onJump?: (id: string) => void }) {
  const [active, setActive] = useState('sec-decision');

  useEffect(() => {
    if (!ready) return;
    const elements = radarSections.map((s) => document.getElementById(s.id)).filter(
      (el): el is HTMLElement => Boolean(el),
    );
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((e) => e.isIntersecting)
          .sort((a, b) => b.intersectionRatio - a.intersectionRatio);
        if (visible[0]) setActive(visible[0].target.id);
      },
      { rootMargin: '-96px 0px -62% 0px', threshold: [0, 0.1, 0.3, 0.6] },
    );
    elements.forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, [ready]);

  const goto = (id: string) => {
    if (onJump) return onJump(id);
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  return (
    <nav className="mb-4 flex gap-1 overflow-x-auto pb-1 scrollbar-thin" aria-label="行业与地缘导航">
      {radarSections.map(({ id, label }) => (
        <button
          key={id}
          type="button"
          onClick={() => goto(id)}
          aria-current={active === id ? 'location' : undefined}
          className={`chip shrink-0 ${active === id ? 'chip-active' : ''}`}
        >
          {label}
        </button>
      ))}
    </nav>
  );
}
