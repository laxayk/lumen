import { Writable } from 'node:stream';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../app';
import { embedPassages, embedQuery, loadTokenCounter } from '../embed';
import { IngestionWorker } from '../jobs/ingestion-worker';
import { createLogger } from '../logger';
import { createHarness, type Harness } from './helpers/harness';

// Real PDF parser + real embedder through the HTTP upload route. Skipped when the model is not
// on disk and the HF hub is unreachable.
let t: Harness;
let available = false;
beforeAll(async () => {
  t = await createHarness();
  try {
    await embedQuery('warmup');
    available = true;
  } catch {
    available = false;
  }
}, 300_000);
afterAll(async () => {
  await t.close();
});

describe('upload -> worker -> ready (real parser and embedder)', () => {
  it('a real PDF becomes ready and answers a vector and a keyword search', async (ctx) => {
    if (!available) return ctx.skip();
    const logger = createLogger('silent', new Writable({ write: (_c, _e, cb) => cb() }));
    const worker = new IngestionWorker({
      repos: t.repos,
      logger,
      embed: (texts) => embedPassages(texts),
      loadTokenCounter
    });
    const app = createApp({
      env: { WEB_ORIGIN: 'http://localhost:3000', NODE_ENV: 'test' },
      logger,
      checkDb: async () => true,
      repos: t.repos,
      ingestion: worker
    });
    const pdf = await PDFDocument.create();
    const font = await pdf.embedFont(StandardFonts.Helvetica);
    const page = pdf.addPage([595, 842]);
    page.drawText('Refunds are accepted within thirty days of purchase.', { x: 50, y: 780, size: 12, font });
    page.drawText('Shipping to Europe takes five business days.', { x: 50, y: 750, size: 12, font });
    const bytes = Buffer.from(await pdf.save());

    const up = await t.asUserA(request(app).post('/documents').attach('file', bytes, 'policy.pdf'));
    expect(up.status).toBe(202);
    await worker.idle();
    const doc = await t.asUserA(request(app).get(`/documents/${up.body.id}`));
    expect(doc.body).toMatchObject({ status: 'ready', isCurrent: true, pages: 1 });

    const q = await embedQuery('How long do I have to return an item?');
    const vec = await t.repos.chunks.searchVector(t.a.id, q, { documentIds: [up.body.id] });
    expect(vec[0]?.content).toContain('Refunds');
    const kw = await t.repos.chunks.searchText(t.a.id, 'shipping europe', { documentIds: [up.body.id] });
    expect(kw[0]?.documentId).toBe(up.body.id);
    expect(await t.repos.chunks.searchVector(t.b.id, q)).toSatisfy((r: unknown[]) => r.length === 1);
  }, 300_000);
});
