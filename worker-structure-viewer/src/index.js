/**
 * Structure Viewer on www.alaydriem.com.
 *
 *   a visitor  --GET /minecraft/structure-viewer/...-->  Worker  --> GitHub Pages
 *
 * The viewer has its own repository, Alaydriem/structure-viewer, which tests,
 * builds and publishes itself to its own GitHub Pages site. This Worker shows
 * that site under this domain. A push to that repository is therefore live
 * here too, without a deploy of this one.
 */

const PATH = '/minecraft/structure-viewer';
const PAGES = 'https://alaydriem.github.io/structure-viewer';

/** Lets a browser ask "has this changed?" in place of loading it again. */
const FORWARDED = ['if-none-match', 'if-modified-since'];

export default {
  async fetch(request) {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return new Response('Method not allowed', { status: 405, headers: { allow: 'GET, HEAD' } });
    }

    const url = new URL(request.url);

    // The page loads its files by relative address, which needs the slash.
    if (url.pathname === PATH) {
      url.pathname += '/';
      return Response.redirect(url.href, 301);
    }

    const headers = new Headers();
    for (const name of FORWARDED) {
      const value = request.headers.get(name);
      if (value !== null) headers.set(name, value);
    }

    let upstream;
    try {
      upstream = await fetch(PAGES + url.pathname.slice(PATH.length), { method: request.method, headers });
    } catch {
      return new Response('Structure Viewer is unavailable', { status: 502 });
    }

    const response = new Response(upstream.body, upstream);
    // github.io asks browsers to use only HTTPS for a year. That choice belongs
    // to this domain, not to a page under it.
    response.headers.delete('strict-transport-security');
    return response;
  },
};
