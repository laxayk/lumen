'use client';
import { useSyncExternalStore } from 'react';

/** Subscribe to an attribute on <html> (theme/panel live there so they are right before hydration). */
export function useHtmlAttr<T extends string>(name: string, serverValue: T): T {
  return useSyncExternalStore(
    (cb) => {
      const mo = new MutationObserver(cb);
      mo.observe(document.documentElement, { attributes: true, attributeFilter: [name] });
      return () => mo.disconnect();
    },
    () => (document.documentElement.getAttribute(name) as T | null) ?? serverValue,
    () => serverValue
  );
}
