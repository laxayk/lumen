export type DetectedType = { ext: 'pdf' | 'docx' | 'txt' | 'md'; mime: string };

const MIME: Record<DetectedType['ext'], string> = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  txt: 'text/plain',
  md: 'text/markdown'
};

export function extensionOf(name: string): string {
  const i = name.lastIndexOf('.');
  return i === -1 ? '' : name.slice(i + 1).toLowerCase();
}

function looksLikeText(buf: Buffer): boolean {
  // UTF-16 with a byte-order mark legitimately contains NUL bytes; the parser decodes it.
  if (buf.length >= 2 && ((buf[0] === 0xff && buf[1] === 0xfe) || (buf[0] === 0xfe && buf[1] === 0xff))) {
    return buf.length % 2 === 0 || buf.length > 2;
  }
  const sample = buf.subarray(0, 8192);
  if (sample.includes(0)) return false;
  // A truncated multi-byte char at the cut is fine; decode leniently and count replacements.
  const decoded = new TextDecoder('utf-8').decode(sample);
  let bad = 0;
  for (const ch of decoded) if (ch === '�') bad++;
  return bad <= 2;
}

/**
 * Decide the real type from the extension AND the bytes. Returns null when they disagree or the
 * type is unsupported (e.g. an .exe renamed .pdf has no %PDF- header).
 */
export function detectFileType(name: string, buf: Buffer): DetectedType | null {
  const ext = extensionOf(name);
  if (buf.length === 0) return null;
  switch (ext) {
    case 'pdf': {
      // The header may be preceded by a little junk; the spec allows it within the first 1 KiB.
      return buf.subarray(0, 1024).includes('%PDF-') ? { ext, mime: MIME.pdf } : null;
    }
    case 'docx': {
      const zip = buf.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]));
      return zip && buf.includes('word/') ? { ext, mime: MIME.docx } : null;
    }
    case 'txt':
    case 'md':
      return looksLikeText(buf) ? { ext, mime: MIME[ext] } : null;
    default:
      return null;
  }
}
