import { describe, expect, it } from 'vitest';
import { BOOT_SCRIPT, resolvePanelState } from './panel';

describe('resolvePanelState', () => {
  it('honours a saved choice at any width', () => {
    expect(resolvePanelState('open', 800)).toBe('open');
    expect(resolvePanelState('collapsed', 1900)).toBe('collapsed');
  });
  it('collapses below 1280px and opens at 1280px and above when nothing is saved', () => {
    expect(resolvePanelState(null, 1279)).toBe('collapsed');
    expect(resolvePanelState(null, 1280)).toBe('open');
  });
  it('ignores garbage values', () => {
    expect(resolvePanelState('weird', 1500)).toBe('open');
  });
});

describe('BOOT_SCRIPT', () => {
  it('is valid JavaScript that sets theme and panel attributes', () => {
    const attrs: Record<string, string> = {};
    const doc = { documentElement: { setAttribute: (k: string, v: string) => (attrs[k] = v) } };
    const store: Record<string, string> = { 'lumen-theme': 'light' };
    new Function('document', 'localStorage', 'innerWidth', BOOT_SCRIPT)(
      doc,
      { getItem: (k: string) => store[k] ?? null },
      1000
    );
    expect(attrs['data-theme']).toBe('light');
    expect(attrs['data-panel']).toBe('collapsed');
  });
  it('defaults to dark when storage throws', () => {
    const attrs: Record<string, string> = {};
    const doc = { documentElement: { setAttribute: (k: string, v: string) => (attrs[k] = v) } };
    const bad = {
      getItem: () => {
        throw new Error('blocked');
      }
    };
    new Function('document', 'localStorage', 'innerWidth', BOOT_SCRIPT)(doc, bad, 1000);
    expect(attrs['data-theme']).toBe('dark');
  });
});
