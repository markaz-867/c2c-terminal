import { useEffect, useRef, useState, type ReactNode } from 'react';

interface Props {
  id: string;
  children: ReactNode;
  /** 未挂载骨架高度，保证锚点跳转与 ScrollSpy 可用 */
  minHeight?: number;
  eager?: boolean;
}

/**
 * 首屏 DOM 压降：折叠区仅在接近视口时挂载真实内容（一次性）。
 * 锚点 id 放在包装层，因此未挂载时点击传导轴仍能平滑滚动到位并触发挂载。
 */
export function DeferredSection({ id, children, minHeight = 260, eager = false }: Props) {
  const [mounted, setMounted] = useState(eager);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (mounted) return;
    if (eager) {
      setMounted(true);
      return;
    }
    const el = ref.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setMounted(true);
          observer.disconnect();
        }
      },
      { rootMargin: '320px 0px' },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [mounted, eager]);

  const visible = mounted || eager;
  return (
    <div
      ref={ref}
      id={id}
      className="section-anchor"
      style={visible ? undefined : { minHeight }}
      data-deferred={visible ? undefined : id}
    >
      {visible ? children : null}
    </div>
  );
}
