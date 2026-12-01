import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const HSTS = 'Strict-Transport-Security: max-age=31536000; includeSubDomains';

describe('Cloudflare Pages _headers', () => {
  const source = readFileSync(resolve(process.cwd(), '_headers'), 'utf8');

  it('sends a one-year HSTS policy with includeSubDomains on every response', () => {
    expect(source).toContain(`/*\n  ${HSTS}`);
    expect(source).not.toMatch(/Strict-Transport-Security:.*604800/);
    expect(source).not.toMatch(/Strict-Transport-Security:.*preload/);
  });
});
