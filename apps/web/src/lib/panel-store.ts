'use client';
import { PANEL_STORAGE_KEY, type PanelState } from './panel';

export function getPanel(): PanelState {
  return document.documentElement.getAttribute('data-panel') === 'collapsed' ? 'collapsed' : 'open';
}

export function setPanel(state: PanelState): void {
  document.documentElement.setAttribute('data-panel', state);
  try {
    localStorage.setItem(PANEL_STORAGE_KEY, state);
  } catch {
    /* storage blocked: the choice still applies for this session */
  }
}

export function togglePanel(): void {
  setPanel(getPanel() === 'open' ? 'collapsed' : 'open');
}
