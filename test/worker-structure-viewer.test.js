import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import worker from '../worker-structure-viewer/src/index.js';

const PAGE = 'https://www.alaydriem.com/minecraft/structure-viewer';
const PAGES = 'https://alaydriem.github.io/structure-viewer';

const ask = (path, init) => worker.fetch(new Request(`${PAGE}${path}`, init));

describe('structure viewer worker', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('body', {
      status: 200,
      headers: {
        'content-type': 'text/javascript',
        'cache-control': 'max-age=600',
        etag: '"abc"',
        'strict-transport-security': 'max-age=31556952',
      },
    })));
  });
  afterEach(() => vi.unstubAllGlobals());

  // The page loads its files by relative address, so without the slash they
  // would be looked for under /minecraft/.
  it('adds the missing slash, and keeps the query', async () => {
    const response = await ask('?a=1');
    expect(response.status).toBe(301);
    expect(response.headers.get('location')).toBe(`${PAGE}/?a=1`);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('serves each path from the project site', async () => {
    for (const path of ['/', '/site.js', '/viewer/page.html']) {
      const response = await ask(path);
      expect(response.status).toBe(200);
      expect(await response.text()).toBe('body');
      expect(fetch.mock.lastCall[0]).toBe(`${PAGES}${path}`);
    }
  });

  it('keeps the headers of the file, but not the HTTPS rule of github.io', async () => {
    const { headers } = await ask('/site.js');
    expect(headers.get('content-type')).toBe('text/javascript');
    expect(headers.get('cache-control')).toBe('max-age=600');
    expect(headers.get('etag')).toBe('"abc"');
    expect(headers.has('strict-transport-security')).toBe(false);
  });

  it('sends on the cache check, and no cookies', async () => {
    await ask('/site.js', { headers: { 'if-none-match': '"abc"', cookie: 'a=1' } });
    const sent = new Headers(fetch.mock.lastCall[1].headers);
    expect([...sent]).toEqual([['if-none-match', '"abc"']]);
  });

  it('passes on "not changed" and "not found"', async () => {
    for (const status of [304, 404]) {
      fetch.mockResolvedValueOnce(new Response(null, { status }));
      expect((await ask('/x')).status).toBe(status);
    }
  });

  it('refuses anything but reading', async () => {
    const response = await ask('/', { method: 'POST', body: 'x' });
    expect(response.status).toBe(405);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('says so when GitHub cannot be reached', async () => {
    fetch.mockRejectedValueOnce(new Error('down'));
    expect((await ask('/')).status).toBe(502);
  });

  it('never leaves the project site host', async () => {
    for (const path of ['//evil.example/x', '/@evil.example/x', '/%2e%2e%2f%2e%2e/x']) {
      await ask(path);
      expect(new URL(fetch.mock.lastCall[0]).origin).toBe('https://alaydriem.github.io');
    }
  });
});
