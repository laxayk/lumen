/**
 * Deterministic extractive "demo model" (LUM-041). Enabled only with LLM_MODE=fake, never in
 * production. It implements the same `chat` interface as the Groq client and answers by copying the
 * best-matching line of a retrieved passage verbatim, so every citation quote is verifiable. It is
 * NOT a language model: it cannot paraphrase, combine facts or calculate. For development, QA and
 * demos without an API key. Nothing here logs.
 */
import type { ChatRequest, ChatResult } from './groq.js';

const STOP = new Set(
  'the a an of to in is are what which who how many much does do for and or on at by with from that this it its be as was were has have had when where why not within under per about tell me document say says'.split(
    ' '
  )
);
const toks = (s: string) =>
  (s.toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}.,$%-]*/gu) ?? [])
    .map((w) => w.replace(/[.,]+$/, ''))
    .filter((w) => !STOP.has(w) && w.length > 1);

const MODEL = 'demo-extractive';
const MIN_SCORE = 0.5;

function rewrite(user: string): string {
  const conv = /<<<CONVERSATION\n([\s\S]*?)\nEND CONVERSATION>>>/.exec(user)?.[1] ?? '';
  const lastUser = [...conv.matchAll(/^User: (.*)$/gm)].pop()?.[1] ?? '';
  const q = /Follow-up question: (.*)$/s.exec(user)?.[1] ?? '';
  return `${lastUser} ${q}`.trim();
}

function answer(user: string): string {
  const q = /QUESTION:\n([\s\S]*?)(?:\n\nThis question may need|$)/.exec(user)?.[1] ?? '';
  const qw = new Set(toks(q));
  const passages = [...user.matchAll(/<<<PASSAGE id="([^"]*)"[^>]*>>>\n([\s\S]*?)\n<<<END PASSAGE>>>/g)];
  let best = { score: 0, id: '', quote: '' };
  for (const [, id, text] of passages) {
    const lines = (text ?? '').split('\n');
    // a table row is scored together with its header line (the row alone lacks the column names)
    const header = lines.length > 1 && lines[0]!.includes('|') ? toks(lines[0]!) : [];
    for (const [i, line] of lines.entries()) {
      const lw = new Set([...toks(line), ...(i > 0 && line.includes('|') ? header : [])]);
      if (lw.size === 0 || qw.size === 0) continue;
      let hit = 0;
      for (const w of qw) if (lw.has(w)) hit++;
      // tiny bonus for lines with figures: a table row beats its header on a tie
      const score = hit / qw.size + (hit > 0 && /\d/.test(line) ? 0.001 : 0);
      if (score > best.score) best = { score, id: id ?? '', quote: line.trim().slice(0, 200).trim() };
    }
  }
  if (best.score < MIN_SCORE || best.quote.length <= 3) {
    return JSON.stringify({ answerable: false, answer: '', citations: [] });
  }
  return JSON.stringify({
    answerable: true,
    answer: best.quote,
    citations: [{ chunkId: best.id, quote: best.quote }]
  });
}

function summary(user: string): string {
  const texts = [...user.matchAll(/<<<PASSAGE[^>]*>>>\n([\s\S]*?)\n<<<END PASSAGE>>>/g)].map((m) =>
    (m[1] ?? '').replace(/\s+/g, ' ').trim()
  );
  const sentences = texts
    .flatMap((t) => t.split(/(?<=[.!?])\s+/))
    .map((s) => s.trim())
    .filter((s) => s.split(' ').length >= 4 && !s.includes('|'));
  const picked = sentences.slice(0, 3);
  const body = picked.length > 0 ? picked.join(' ') : (texts[0] ?? '').slice(0, 300);
  const text = `Demo summary (copied from the document, not written by a language model): ${body}`;
  const freq = new Map<string, number>();
  for (const t of texts) {
    for (const w of t.toLowerCase().match(/\p{L}{5,}/gu) ?? []) {
      if (!STOP.has(w)) freq.set(w, (freq.get(w) ?? 0) + 1);
    }
  }
  const topics = [...freq.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 5)
    .map(([w]) => w);
  const questions = (topics.length > 0 ? topics : ['document'])
    .slice(0, 4)
    .map((w) => `What does the document say about ${w}?`);
  return JSON.stringify({ summary: text, topics, questions });
}

export function createFakeLlm() {
  return {
    async chat(req: ChatRequest): Promise<ChatResult> {
      const sys = req.messages[0]?.content ?? '';
      const user = req.messages[1]?.content ?? '';
      const base = { model: MODEL, degraded: false };
      if (sys.startsWith('You rewrite')) return { ...base, content: rewrite(user) };
      if (sys.startsWith('You write short')) return { ...base, content: summary(user) };
      if (sys.startsWith('Convert the user message')) return { ...base, content: user };
      return { ...base, content: answer(user) };
    }
  };
}
