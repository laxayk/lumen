'use client';
import { useEffect } from 'react';

/**
 * Ambient ombre glow + grain, and the single pointer listener that drives every spotlight card
 * (anything with the `.spot` class gets --x/--y). With prefers-reduced-motion no listener is attached,
 * so nothing follows the cursor.
 */
export function Ambient() {
  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    let frame = 0;
    let last: PointerEvent | null = null;

    const paint = () => {
      frame = 0;
      if (!last) return;
      const { clientX, clientY } = last;
      const root = document.documentElement;
      root.style.setProperty('--mx', `${clientX}px`);
      root.style.setProperty('--my', `${clientY}px`);
      document.querySelectorAll<HTMLElement>('.spot').forEach((el) => {
        const r = el.getBoundingClientRect();
        el.style.setProperty('--x', `${clientX - r.left}px`);
        el.style.setProperty('--y', `${clientY - r.top}px`);
      });
    };
    const onMove = (e: PointerEvent) => {
      last = e;
      if (!frame) frame = requestAnimationFrame(paint);
    };
    const sync = () => {
      window.removeEventListener('pointermove', onMove);
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      if (!mq.matches) window.addEventListener('pointermove', onMove, { passive: true });
    };
    sync();
    mq.addEventListener('change', sync);
    return () => {
      mq.removeEventListener('change', sync);
      window.removeEventListener('pointermove', onMove);
      if (frame) cancelAnimationFrame(frame);
    };
  }, []);

  return (
    <>
      <div className="ambient" aria-hidden="true" />
      <div className="grain" aria-hidden="true" />
    </>
  );
}
