import { describe, expect, it } from 'vitest';
import { safeNext } from './validation';

describe('QA wave 4: open redirect via ?next=', () => {
  // Browsers strip tab/newline/CR from URLs, so "/\t/evil.test" becomes "//evil.test" (protocol-relative).
  // Reproduced end to end: /login?next=/%09/evil.test then login lands on http://evil.test/.
  it.fails('rejects a next value containing tab, newline or carriage return', () => {
    for (const bad of ['/\t/evil.test', '/\n/evil.test', '/\r/evil.test']) {
      expect(safeNext(bad)).toBe('/app');
    }
  });
});
