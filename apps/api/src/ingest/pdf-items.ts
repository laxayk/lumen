/**
 * Low-level pdf.js access. Pages are streamed one at a time (and cleaned up after use) so a
 * 100+ page file never holds more than one page of pdf.js state at once.
 */
import { getDocument, Util } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { IngestError } from './types.js';

/** One positioned run of text, in PDF user space (origin bottom-left, y grows upwards). */
export interface PdfItem {
  str: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface RawPage {
  page: number;
  items: PdfItem[];
  /** Page height in PDF units (for footer / continuation heuristics). */
  height: number;
  /** Text items skipped because they were not horizontal in the page view (rotated text). */
  rotatedDropped: number;
  /** True if the page paints at least one image (used to tell "scanned" from "blank"). */
  hasImages: boolean;
}

export const MSG = {
  scanned: "No text layer found. Scanned PDFs aren't supported yet.",
  encrypted: 'This PDF is password-protected. Remove the password and upload it again.',
  corrupt: "This PDF is corrupt or isn't a valid PDF file, so it can't be read.",
  empty: 'This PDF has no readable content.'
} as const;

// Operator ids are resolved from the library at runtime rather than hard-coded.
async function imageOps(): Promise<Set<number>> {
  const { OPS } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const o = OPS as Record<string, number>;
  return new Set(
    [
      'paintImageXObject',
      'paintInlineImageXObject',
      'paintImageMaskXObject',
      'paintJpegXObject',
      'paintImageXObjectRepeat'
    ]
      .map((k) => o[k])
      .filter((v): v is number => typeof v === 'number')
  );
}

interface PdfException {
  name?: string;
  code?: number;
}

function classify(err: unknown): IngestError {
  const e = err as PdfException;
  if (e?.name === 'PasswordException') return new IngestError('encrypted', MSG.encrypted);
  return new IngestError('corrupt', MSG.corrupt);
}

/** Async generator over pages. Throws IngestError('encrypted'|'corrupt'). */
export async function* readPdfPages(data: Uint8Array): AsyncGenerator<RawPage, void, void> {
  // pdf.js transfers/detaches the buffer, so hand it a copy.
  const loadingTask = getDocument({
    data: new Uint8Array(data),
    useSystemFonts: false,
    disableFontFace: true,
    verbosity: 0
  });
  let doc;
  try {
    doc = await loadingTask.promise;
  } catch (err) {
    await loadingTask.destroy().catch(() => undefined);
    throw classify(err);
  }
  try {
    const ops = await imageOps();
    for (let n = 1; n <= doc.numPages; n++) {
      let page;
      try {
        page = await doc.getPage(n);
        const content = await page.getTextContent();
        const items: PdfItem[] = [];
        // Work in the page's VIEW space so /Rotate pages whose text reads horizontally are kept,
        // while text that is vertical or diagonal in the view is skipped (it would come out as
        // garbled "rows"). Coordinates are converted back to y-up.
        const viewport = page.getViewport({ scale: 1 });
        let rotatedDropped = 0;
        for (const it of content.items) {
          if (!('str' in it) || it.str.trim() === '') continue; // pdf.js emits blank items that span gaps
          const c = Util.transform(viewport.transform, it.transform as number[]) as number[];
          const a = c[0] ?? 0;
          const b = c[1] ?? 0;
          if (a <= 0 || Math.abs(b) > 0.2 * a) {
            rotatedDropped++;
            continue;
          }
          items.push({
            str: it.str,
            x: c[4] ?? 0,
            y: viewport.height - (c[5] ?? 0),
            width: it.width,
            height: it.height || Math.abs(c[3] ?? 0)
          });
        }
        // Only pay for the operator list on pages that look text-free.
        let hasImages = false;
        if (items.length < 3) {
          const list = await page.getOperatorList();
          hasImages = list.fnArray.some((f: number) => ops.has(f));
        }
        yield { page: n, items, height: viewport.height, rotatedDropped, hasImages };
      } catch (err) {
        if (err instanceof IngestError) throw err;
        throw classify(err);
      } finally {
        page?.cleanup();
      }
    }
  } finally {
    await loadingTask.destroy().catch(() => undefined);
  }
}

/** Count of non-whitespace characters in a page's items. */
export function visibleChars(items: PdfItem[]): number {
  let n = 0;
  for (const it of items) n += it.str.replace(/\s+/g, '').length;
  return n;
}
