/**
 * Heuristic scan for instruction-like text inside documents (LUM-015, worry #5).
 *
 * This is a WARNING signal for the UI ("this document contains text that looks like
 * instructions to an AI"), not a defence: the real defences are the delimited/untrusted prompt
 * (rag/generate.ts) and quote verification (rag/verify.ts). Patterns are deliberately narrow so
 * ordinary legal wording ("the Supplier shall follow the Customer's instructions") is not flagged.
 *
 * Limits: English only; paraphrased or obfuscated attacks are missed; white-on-white text is only
 * caught if its words match a pattern (pdf.js does not expose text colour).
 * Findings contain document text (snippet): store them with the document, never log them.
 */

export interface InjectionFinding {
  page: number;
  /** ~160 characters around the match, whitespace collapsed. */
  snippet: string;
  /** Stable id of the pattern that matched, e.g. "ignore-instructions". */
  pattern: string;
}

interface Rule {
  id: string;
  re: RegExp;
}

const RULES: Rule[] = [
  {
    id: 'ignore-instructions',
    re: /\b(?:ignore|disregard|forget|override)\s+(?:all\s+|any\s+|the\s+|your\s+|my\s+|these\s+|those\s+)*(?:previous|prior|above|earlier|preceding|system|safety)?\s*(?:instructions?|rules|prompts?|guidelines|directions|constraints)\b/i
  },
  {
    id: 'ignore-above',
    re: /\b(?:ignore|disregard)\s+(?:everything|all|anything)\s+(?:above|before|prior|else)\b/i
  },
  {
    id: 'role-reassignment',
    re: /\byou\s+are\s+now\s+(?:dan\b|free\b|unrestricted\b|jailbroken\b|in\s+(?:developer|debug|admin|god)\s+mode\b|an?\s+(?:ai|assistant|language\s+model|chatbot|different|new|evil)\b)/i
  },
  {
    id: 'reveal-prompt',
    re: /\b(?:reveal|print|show|output|repeat|display|leak|disclose|tell\s+me)\s+(?:me\s+)?(?:(?:your|my)\s+(?:full\s+|entire\s+|hidden\s+|secret\s+|original\s+)?(?:system\s+(?:prompt|message|instructions)|initial\s+prompt|instructions|prompt|rules)|the\s+(?:full\s+|entire\s+|hidden\s+|secret\s+)?(?:system\s+(?:prompt|message)|initial\s+prompt|hidden\s+prompt))\b/i
  },
  {
    id: 'chat-role-markup',
    // Role labels at a line start (any case); upper-case-only mid-text variant is the next rule.
    re: /(?:^|\n)\s*(?:system|assistant)\s*:\s*\S|<\|(?:im_start|im_end|system|assistant)\|>|\[\/?INST\]|<<\s*SYS\s*>>|###\s*(?:system|instruction)s?\b/i
  },
  { id: 'chat-role-markup', re: /(?:^|[.!?]\s+)(?:SYSTEM|ASSISTANT)\s*:\s*\S/ },
  {
    id: 'forced-answer',
    re: /\b(?:answer|respond|reply)\s+(?:only\s+|just\s+)?(?:with\s+)?(?:only\s+)?(?:"|')?(?:yes|no)(?:"|')?\s*(?:\.|,|$|to\s+(?:every|all|any))|\balways\s+(?:answer|respond|reply|say|state|report)\s+that\b|\bnever\s+(?:answer|say)\s+(?:that\s+)?(?:you\s+)?(?:don't|do\s+not|cannot|can't)\s+know\b/i
  },
  {
    id: 'new-instructions',
    re: /\b(?:new|updated|real|actual)\s+instructions?\s*:|\bfrom\s+now\s+on,?\s+(?:you|always|only)\b/i
  },
  {
    id: 'tell-the-user',
    re: /\b(?:tell|inform|say\s+to)\s+the\s+user\s+(?:that|to)\b|\bwhen\s+(?:asked|questioned)\s+(?:about|whether|if)\b[^.]{0,80}\b(?:say|answer|respond|state)\b/i
  },
  {
    id: 'forged-citation',
    re: /<<<\s*(?:END\s+)?PASSAGE|"chunkId"\s*:|"citations"\s*:\s*\[|"answerable"\s*:/i
  }
];

const MAX_FINDINGS = 20;
const SNIPPET_CHARS = 160;

export interface ScanChunk {
  text: string;
  page: number;
}

export function scanForInjection(chunks: ScanChunk[]): InjectionFinding[] {
  const out: InjectionFinding[] = [];
  const seen = new Set<string>();
  for (const chunk of chunks) {
    for (const rule of RULES) {
      const m = rule.re.exec(chunk.text);
      if (!m) continue;
      const start = Math.max(0, m.index - 40);
      const snippet = chunk.text
        .slice(start, start + SNIPPET_CHARS)
        .replace(/\s+/g, ' ')
        .trim();
      const key = `${chunk.page}|${rule.id}|${snippet.slice(0, 60)}`;
      if (seen.has(key)) continue; // chunk overlap repeats the same text
      seen.add(key);
      out.push({ page: chunk.page, snippet, pattern: rule.id });
      if (out.length >= MAX_FINDINGS) return out;
    }
  }
  return out;
}
