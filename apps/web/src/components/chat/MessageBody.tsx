import type { Citation } from '@lumen/shared';
import { Fragment, useMemo } from 'react';
import { parseMessage, type Inline } from '@/lib/render-message';

/**
 * Renders answer text. Everything is a React text node (escaped), never HTML: model output and document
 * text are untrusted. See lib/render-message.ts for the supported subset.
 */
export function MessageBody({
  content,
  citations,
  litN,
  onCite
}: {
  content: string;
  citations: Citation[];
  litN: number | null;
  onCite: (n: number) => void;
}) {
  const blocks = useMemo(
    () => parseMessage(content, new Set(citations.map((c) => c.n))),
    [content, citations]
  );

  const inline = (parts: Inline[]) =>
    parts.map((p, k) =>
      p.t === 'b' ? (
        <b key={k}>{p.v}</b>
      ) : p.t === 'cite' ? (
        <button
          key={k}
          type="button"
          className={`cite${litN === p.n ? ' on' : ''}`}
          aria-label={`Show source ${p.n}`}
          aria-pressed={litN === p.n}
          onClick={() => onCite(p.n)}
        >
          {p.n}
        </button>
      ) : (
        <Fragment key={k}>{p.v}</Fragment>
      )
    );

  return (
    <>
      {blocks.map((b, i) =>
        b.t === 'p' ? (
          <p key={i}>{inline(b.inline)}</p>
        ) : b.t === 'ul' ? (
          <ul key={i} style={{ margin: '0 0 8px 18px', listStyle: 'disc', lineHeight: 1.65, fontSize: 14.5 }}>
            {b.items.map((it, j) => (
              <li key={j}>{inline(it)}</li>
            ))}
          </ul>
        ) : (
          <div
            key={i}
            className="tablewrap"
            tabIndex={0}
            role="region"
            aria-label="Table from your documents"
          >
            <table>
              <thead>
                <tr>
                  {b.head.map((h, c) => (
                    <th key={c} className={b.align[c] === 'right' ? 'num' : undefined}>
                      {inline(h)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {b.rows.map((r, ri) => (
                  <tr key={ri}>
                    {r.map((cell, c) => (
                      <td key={c} className={b.align[c] === 'right' ? 'num' : undefined}>
                        {inline(cell)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      )}
    </>
  );
}
