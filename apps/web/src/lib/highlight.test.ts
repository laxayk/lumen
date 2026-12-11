import { describe, expect, it } from 'vitest';
import { highlight } from './highlight';

describe('highlight', () => {
  it('splits around the quote', () => {
    expect(highlight('a QUOTE b', 'QUOTE')).toEqual([{ v: 'a ' }, { v: 'QUOTE', hit: true }, { v: ' b' }]);
  });
  it('shows the quote alone when there is no passage', () => {
    expect(highlight(undefined, 'Q')).toEqual([{ v: 'Q', hit: true }]);
  });
  it('falls back to the quote alone when it is missing from the passage', () => {
    expect(highlight('abc', 'zzz')).toEqual([{ v: 'zzz', hit: true }]);
  });
});
