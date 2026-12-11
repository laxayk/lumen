export const PANEL_STORAGE_KEY = 'lumen-panel';
export const THEME_STORAGE_KEY = 'lumen-theme';
export const PANEL_AUTO_COLLAPSE_BELOW = 1280;

export type PanelState = 'open' | 'collapsed';

/** A saved choice wins; otherwise the panel starts collapsed on narrow screens (decision D16). */
export function resolvePanelState(saved: string | null, viewportWidth: number): PanelState {
  if (saved === 'open' || saved === 'collapsed') return saved;
  return viewportWidth < PANEL_AUTO_COLLAPSE_BELOW ? 'collapsed' : 'open';
}

/**
 * Runs before first paint (inline in <head>) so the theme and panel never flash.
 * Keep it dependency-free: it is stringified into the page.
 */
export const BOOT_SCRIPT = `(function(){try{var d=document.documentElement,s=localStorage;var t=s.getItem('${THEME_STORAGE_KEY}');d.setAttribute('data-theme',t==='light'?'light':'dark');var p=s.getItem('${PANEL_STORAGE_KEY}');d.setAttribute('data-panel',p==='open'||p==='collapsed'?p:(innerWidth<${PANEL_AUTO_COLLAPSE_BELOW}?'collapsed':'open'))}catch(e){var d=document.documentElement;d.setAttribute('data-theme','dark');d.setAttribute('data-panel','open')}})()`;
