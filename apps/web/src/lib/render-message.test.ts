import { describe, expect, it } from 'vitest';
import { parseInline, parseMessage } from './render-message';

const ns = new Set([1, 2]);

describe('parseInline', () => {
  it('splits bold and citation markers', () => {
    expect(parseInline('Notice is **60 days**.[1] Done[2]', ns)).toEqual([
      { t: 'text', v: 'Notice is ' },
      { t: 'b', v: '60 days' },
      { t: 'text', v: '.' },
      { t: 'cite', n: 1 },
      { t: 'text', v: ' Done' },
      { t: 'cite', n: 2 }
    ]);
  });
  it('leaves unknown markers as text', () => {
    expect(parseInline('see [7]', ns)).toEqual([{ t: 'text', v: 'see [7]' }]);
  });
  it('keeps HTML as literal text', () => {
    expect(parseInline('<img src=x onerror=alert(1)>', ns)).toEqual([
      { t: 'text', v: '<img src=x onerror=alert(1)>' }
    ]);
  });
});

describe('parseMessage', () => {
  it('parses paragraphs, bullets and a table', () => {
    const blocks = parseMessage(
      [
        'Q3 revenue:[1]',
        '',
        '| Region | Q3 revenue |',
        '|---|---:|',
        '| EMEA | $31.7M |',
        '',
        '- one',
        '- two'
      ].join('\n'),
      ns
    );
    expect(blocks.map((b) => b.t)).toEqual(['p', 'table', 'ul']);
    const table = blocks[1];
    expect(table?.t === 'table' && table.align).toEqual(['left', 'right']);
    expect(table?.t === 'table' && table.rows).toHaveLength(1);
  });
  it('does not treat a lone pipe sentence as a table', () => {
    expect(parseMessage('a | b are options', ns).map((b) => b.t)).toEqual(['p']);
  });
});
