/* global Request, Response */

import { describe, expect, it, vi } from 'vitest';
import worker from '../../cloudflare/canonical-host.js';

describe('canonical host worker', () => {
  it('redirects www.fractals.fans to the apex and keeps the path and query', async () => {
    const assetsFetch = vi.fn();
    const response = await worker.fetch(
      new Request('https://www.fractals.fans/share?zoom=2'),
      { ASSETS: { fetch: assetsFetch } }
    );

    expect(response.status).toBe(301);
    expect(response.headers.get('location')).toBe('https://fractals.fans/share?zoom=2');
    expect(assetsFetch).not.toHaveBeenCalled();
  });

  it('serves apex and workers.dev requests from static assets', async () => {
    const assetResponse = new Response('ok', { status: 200 });
    const assetsFetch = vi.fn(async () => assetResponse);
    const request = new Request('https://fractals.fans/');

    const response = await worker.fetch(request, { ASSETS: { fetch: assetsFetch } });

    expect(response).toBe(assetResponse);
    expect(assetsFetch).toHaveBeenCalledWith(request);
  });
});
