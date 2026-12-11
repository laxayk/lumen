import { describe, expect, it } from 'vitest';
import { pageList, pagesWarning } from './pages-warning';

describe('pages warning', () => {
  it('reads optional fields defensively', () => {
    expect(pageList({ emptyPages: [1, 7, 'x', -2, 3.5] }, 'emptyPages')).toEqual([1, 7]);
    expect(pageList(null, 'emptyPages')).toEqual([]);
    expect(pageList({}, 'emptyPages')).toEqual([]);
  });
  it('words the warning', () => {
    expect(pagesWarning([1, 7], [])).toBe('Pages 1, 7 had no readable text.');
    expect(pagesWarning([4], [])).toBe('Page 4 had no readable text.');
    expect(pagesWarning([], [3])).toContain('Page 3 may be unreliable');
    expect(pagesWarning([1, 2, 3, 4, 5, 6, 7, 8], [])).toContain('and 2 more');
    expect(pagesWarning([], [])).toBeNull();
  });
});
