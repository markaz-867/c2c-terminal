import { useEffect, useState } from 'react';

interface AxisItem {
  id: string;
  label: string;
  sub: string;
}

const SECTIONS: AxisItem[] = [
  { id: 'sec-decision', label: '决', sub: '决策台' },
  { id: 'sec-overview', label: 'L4', sub: '总览' },
  { id: 'sec-chain', label: '链', sub: '传导' },
  { id: 'sec-l1', label: 'L1', sub: 'Capex' },
  { id: 'sec-l2', label: 'L2', sub: '赛道' },
  { id: 'sec-l3', label: 'L3', sub: '应用' },
  { id: 'sec-calendar', label: '历', sub: '日历' },
  { id: 'sec-macro', label: '宏', sub: '宏观' },
  { id: 'sec-governance', label: '治', sub: '口径' },
];

/** 左侧 L1→L4 传导纵轴 + IntersectionObserver 真实 ScrollSpy */
export function ConductionAxis({ ready }: { ready: boolean }) {
  const [active, setActive] = useState('sec-decision');

  useEffect(() => {
    if (!ready) return;
    const elements = SECTIONS.map((s) => document.getElementById(s.id)).filter(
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
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  return (
    <>
      <aside className="sticky top-14 hidden h-[calc(100vh-56px)] w-[76px] shrink-0 flex-col items-center border-r border-line bg-surface py-5 desk:flex">
        <div className="mb-4 text-[9px] tracking-[0.2em] text-ink-3">传导轴</div>
        <div className="relative flex flex-1 flex-col items-center justify-between">
          <div className="absolute bottom-3 left-1/2 top-3 w-px -translate-x-1/2 bg-line" />
          {SECTIONS.map((s) => {
            const on = active === s.id;
            return (
              <button
                key={s.id}
                type="button"
                onClick={() => goto(s.id)}
                className="group relative z-10 flex flex-col items-center gap-1"
                aria-current={on ? 'true' : undefined}
                aria-label={`跳转到${s.sub}`}
              >
                <span
                  className={`h-2.5 w-2.5 rounded-full border-2 ${
                    on ? 'axis-active border-accent bg-accent' : 'border-line bg-surface group-hover:border-accent'
                  }`}
                />
                <span className={`text-[11px] font-semibold ${on ? 'text-accent' : 'text-ink-2'}`}>{s.label}</span>
                <span className="text-[9px] text-ink-3">{s.sub}</span>
              </button>
            );
          })}
        </div>
        <div className="mt-4 text-[9px] text-ink-3">L1→L4</div>
      </aside>

      <nav className="sticky top-14 z-30 flex w-full gap-1 overflow-x-auto border-b border-line bg-surface px-3 py-1.5 shadow-sm scrollbar-thin desk:hidden" aria-label="传导轴快捷导航">
        {SECTIONS.map((s) => (
          <button
            key={s.id}
            type="button"
            onClick={() => goto(s.id)}
            className={`chip shrink-0 ${active === s.id ? 'border-accent text-accent' : ''}`}
          >
            {s.label} {s.sub}
          </button>
        ))}
      </nav>
    </>
  );
}
