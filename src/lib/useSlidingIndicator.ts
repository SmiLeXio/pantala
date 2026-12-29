import { useLayoutEffect, useRef, useState, type CSSProperties } from "react";

export interface SlidingIndicator {
  x: number;
  y: number;
  width: number;
  height: number;
  ready: boolean;
  animate: boolean;
}

const SLIDE_TRANSITION =
  "transform 380ms cubic-bezier(0.22, 1, 0.36, 1), width 380ms cubic-bezier(0.22, 1, 0.36, 1), height 380ms cubic-bezier(0.22, 1, 0.36, 1), opacity 180ms ease";

export function indicatorStyle(indicator: SlidingIndicator): CSSProperties {
  return {
    width: indicator.width,
    height: indicator.height,
    opacity: indicator.ready ? 1 : 0,
    transform: `translate3d(${indicator.x}px, ${indicator.y}px, 0)`,
    transition: indicator.animate ? SLIDE_TRANSITION : "none",
  };
}

/**
 * Measures the active item inside a relatively-positioned strip so a single
 * floating pill can slide between items, matching the file tab indicator.
 */
export function useSlidingIndicator(activeKey: string | null, signature = "") {
  const stripRef = useRef<HTMLDivElement | null>(null);
  const itemsRef = useRef<Map<string, HTMLElement>>(new Map());
  const readyRef = useRef(false);
  const [indicator, setIndicator] = useState<SlidingIndicator>({
    x: 0,
    y: 0,
    width: 0,
    height: 0,
    ready: false,
    animate: false,
  });

  useLayoutEffect(() => {
    const strip = stripRef.current;
    const activeEl = activeKey ? itemsRef.current.get(activeKey) : null;
    if (!strip || !activeEl) {
      readyRef.current = false;
      setIndicator((prev) =>
        prev.ready ? { ...prev, ready: false, animate: false } : prev,
      );
      return;
    }
    let raf = 0;
    const measure = () => {
      const stripRect = strip.getBoundingClientRect();
      const rect = activeEl.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const next = {
        x: rect.left - stripRect.left,
        y: rect.top - stripRect.top,
        width: rect.width,
        height: rect.height,
      };
      if (!readyRef.current) {
        readyRef.current = true;
        setIndicator({ ...next, ready: true, animate: false });
        raf = requestAnimationFrame(() => {
          setIndicator((cur) => (cur.ready ? { ...cur, animate: true } : cur));
        });
      } else {
        setIndicator({ ...next, ready: true, animate: true });
      }
    };
    measure();
    const observer =
      typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
    observer?.observe(strip);
    observer?.observe(activeEl);
    window.addEventListener("resize", measure);
    return () => {
      cancelAnimationFrame(raf);
      observer?.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [activeKey, signature]);

  const setItemRef = (key: string) => (el: HTMLElement | null) => {
    if (el) itemsRef.current.set(key, el);
    else itemsRef.current.delete(key);
  };

  return { stripRef, setItemRef, indicator };
}
