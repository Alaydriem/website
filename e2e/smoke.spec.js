import { readFileSync, readdirSync } from 'node:fs';
import { expect, test } from '@playwright/test';

/**
 * Picks a generated video page off disk.
 *
 * The /videos/ index links to none of them, so a crawler cannot reach one, and
 * hard-coding a video id would rot as the channel changes.
 */
function anyVideoSlug() {
  return readdirSync('dist/videos', { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)[0];
}

/** A live payload the page should accept, stamped relative to the browser. */
const LIVE_PAYLOAD = {
  live: true,
  platform: 'twitch',
  title: 'Cathedral roof, night four',
  url: 'https://twitch.tv/alaydriem',
  viewers: 1204,
};

async function mockLive(page, body) {
  await page.route('**/api/live*', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) }));
}

/*
 * In production /api/live is served by a Cloudflare Worker on a route ahead of
 * the static host. A static build has no such route, so without this every test
 * sees a 404 the real site never returns.
 *
 * That 404 arrives asynchronously, after first paint, which made the console
 * assertion below a race: it passed on one CI run and failed on the next
 * against identical code. Defaulting to the shape the Worker actually serves
 * when nothing is live removes both the false failure and the flake.
 *
 * Playwright matches the most recently registered route first, so any test can
 * override this by calling page.route again.
 */
test.beforeEach(async ({ page }) => {
  await page.route('**/api/live*', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ live: false }),
    }));

  await stubPlayers(page);
});

/*
 * The live takeover frames a real Twitch or YouTube player. Left alone the
 * suite would reach out to those hosts on every run, which is slow, offline-
 * hostile, and a flake waiting to happen. The tests care that the right src is
 * set, never what the player renders.
 */
export async function stubPlayers(page) {
  for (const host of ['**://player.twitch.tv/**', '**://*.youtube-nocookie.com/**']) {
    await page.route(host, (route) =>
      route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>player</title>' }));
  }
}

test.describe('the page itself', () => {
  test('renders with styles and no console errors', async ({ page }) => {
    const errors = [];
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
    page.on('pageerror', (e) => errors.push(e.message));

    // networkidle, not the default load: the live check fires after first
    // paint, so anything it logs must be collected before asserting.
    await page.goto('/', { waitUntil: 'networkidle' });

    // A blocked or missing stylesheet leaves the body on its default background.
    const background = await page.evaluate(
      () => getComputedStyle(document.body).backgroundColor);
    expect(background).not.toBe('rgba(0, 0, 0, 0)');
    expect(background).toBe('rgb(15, 10, 28)');

    expect(errors).toEqual([]);
  });

  test('carries no unsubstituted placeholders', async ({ page }) => {
    await page.goto('/');
    const html = await page.content();

    expect(html).not.toContain('__CSP_NONCE__');
    expect(html).not.toContain('intregrity');
    expect(html).not.toContain('’');
  });

  // Go prints a failed verb inline rather than erroring, so "%!d(float64=203)"
  // renders as page copy and the build still succeeds. Hugo decodes every JSON
  // number as float64, which makes %d on data a standing hazard.
  test('contains no Go format errors', async ({ page }) => {
    await page.goto('/');
    const html = await page.content();

    expect(html).not.toMatch(/%!\w?\(/);
  });

  // Astro hashes asset filenames itself, so a stale stylesheet is impossible
  // rather than merely detectable. What still matters is that the reference
  // resolves and the file is content-addressed.
  test('loads a content-hashed stylesheet', async ({ page }) => {
    await page.goto('/');

    const sheets = await page.evaluate(() =>
      [...document.querySelectorAll('link[rel=stylesheet]')].map((el) => el.getAttribute('href')));

    expect(sheets.length).toBeGreaterThan(0);
    for (const href of sheets) {
      expect(href).toMatch(/\/_astro\/.+\.[A-Za-z0-9_-]{8,}\.css$/);
    }
  });

  test('every asset the page references resolves', async ({ page }) => {
    const missing = [];
    page.on('response', (r) => r.status() >= 400 && missing.push(`${r.status()} ${r.url()}`));

    await page.goto('/', { waitUntil: 'networkidle' });

    expect(missing).toEqual([]);
  });
});

test.describe('the hero', () => {
  test('renders pinned, with no network mocking', async ({ page }) => {
    await page.goto('/');

    const hero = page.locator('[data-hero]');
    await expect(hero).toHaveAttribute('data-live', 'false');

    await expect(page.locator('[data-pinned-block]')).toBeVisible();
    await expect(page.locator('[data-live-block]')).toBeHidden();
    await expect(page.locator('[data-pinned-block] .hero__badge')).toHaveText(/start here/i);

    // The primary action must point at a real watch URL.
    await expect(page.locator('[data-pinned-block] .btn--primary'))
      .toHaveAttribute('href', /youtube\.com\/watch\?v=.+/);

    // The player must not load anything while offline.
    await expect(page.locator('[data-live-player]')).not.toHaveAttribute('src', /./);
  });

  /*
   * The background cycler. Three things matter and nothing else does: the page
   * is complete before it runs, it fetches ahead rather than at the moment of
   * the fade, and it does not run at all for someone who asked for less motion.
   */
  test('paints a background before any script runs, and fetches the next one ahead', async ({ page }) => {
    await page.goto('/');

    const layers = page.locator('[data-bg-layer]');
    await expect(layers).toHaveCount(2);

    // The first layer is painted by the stylesheet, so it is on screen whether
    // or not the module ever loads.
    await expect(layers.first()).toHaveClass(/is-active/);
    const painted = await layers.first().evaluate((el) => getComputedStyle(el).backgroundImage);
    expect(painted).toMatch(/cathedral-(sm|md|lg)\.(avif|jpg)/);

    // The second carries the next photograph long before it is shown. That is
    // the whole reason the fade costs nothing when it arrives.
    await expect(layers.nth(1)).not.toHaveClass(/is-active/);
    await expect
      .poll(() => layers.nth(1).evaluate((el) => el.style.backgroundImage))
      .toMatch(/assets\/images\/bg\/\w+-(sm|md|lg)/);

    const queued = await layers.nth(1).evaluate((el) => el.style.backgroundImage);
    expect(queued).not.toMatch(/cathedral/);
  });

  test('fades to the next background without moving anything', async ({ page }) => {
    await page.goto('/');

    const layers = page.locator('[data-bg-layer]');
    const before = await page.locator('.hero__inner').boundingBox();

    // The real eight second hold, not a shortened one: a cycle that fires early
    // would be a worse bug than one that never fires.
    await expect(layers.nth(1)).toHaveClass(/is-active/, { timeout: 15000 });
    await expect(layers.first()).not.toHaveClass(/is-active/);

    // Only opacity changes. The hero must never shift under someone reading it.
    expect(await page.locator('.hero__inner').boundingBox()).toEqual(before);
  });

  test('never starts, and never fetches a second photograph, under reduced motion', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });

    const requested = [];
    await page.route('**/assets/images/bg/**', (route) => {
      requested.push(new URL(route.request().url()).pathname);
      return route.continue();
    });

    await page.goto('/');
    const layers = page.locator('[data-bg-layer]');

    await expect(layers.first()).toHaveClass(/is-active/);
    // Nothing queued means nothing downloaded: the idle layer stays empty.
    expect(await layers.nth(1).evaluate((el) => el.style.backgroundImage)).toBe('');

    // A negated assertion passes the moment it is true, so it proves nothing on
    // its own here. Waiting past a full hold is what makes this a real check.
    await page.waitForTimeout(10000);

    await expect(layers.nth(1)).not.toHaveClass(/is-active/);
    expect(await layers.nth(1).evaluate((el) => el.style.backgroundImage)).toBe('');
    expect(requested.filter((path) => !path.includes('cathedral'))).toEqual([]);
  });

  test('moves the copy to the right, clear of the build, once there is room', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');

    await expect(page.locator('.hero__copy')).toHaveCSS('text-align', 'right');

    // Pushed to the far edge of the content column rather than merely
    // right-aligned inside a full-width block. Measured against the column's
    // content box, not the viewport, so a change to page padding does not have
    // to be mirrored here.
    const copy = await page.locator('.hero__copy').boundingBox();
    const column = await page.locator('.hero__inner').evaluate((el) => {
      const box = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      return {
        left: box.left + parseFloat(style.paddingLeft),
        right: box.right - parseFloat(style.paddingRight),
      };
    });

    expect(Math.round(copy.x + copy.width)).toBe(Math.round(column.right));
    expect(copy.x).toBeGreaterThan(column.left + 100);

    // And the rail really is gone, rather than merely hidden.
    await expect(page.locator('.hero__rail')).toHaveCount(0);
  });

  test('shows the projects band, and violet is only on its Bedrock Voice Chat half', async ({ page }) => {
    await page.goto('/');

    const band = page.locator('.band#projects');
    await expect(band).toBeVisible();
    await expect(band.locator('.band__half')).toHaveCount(2);

    const bvc = band.locator('.band__half--bedrock-voice-chat');
    const amml = band.locator('.band__half--amml');
    await expect(bvc.locator('a.band__cta')).toHaveAttribute('href', /bedrockvoicechat\.com/);
    await expect(amml.locator('a.band__cta'))
      .toHaveAttribute('href', 'https://github.com/alaydriem/amml/releases/latest');
    await expect(bvc.locator('a.band__more')).toHaveAttribute('href', '/projects/bedrock-voice-chat/');
    await expect(amml.locator('a.band__more')).toHaveAttribute('href', '/projects/amml/');

    // rgb(130, 57, 216) is --sp-violet, which is also --brand. The rule is that
    // violet marks Bedrock Voice Chat and nothing else, so every element
    // painted with it must be the band's BVC half or a link to the product. A
    // decorative use anywhere else dilutes the one signal the band depends on.
    const stray = await page.evaluate(() =>
      [...document.querySelectorAll('*')]
        .filter((el) => getComputedStyle(el).backgroundColor === 'rgb(130, 57, 216)')
        .filter((el) => !el.classList.contains('band__half--bedrock-voice-chat')
          && !(el.getAttribute('href') || '').includes('bedrockvoicechat.com'))
        .map((el) => el.className.toString() || el.tagName));

    expect(stray).toEqual([]);
  });

  test('the nav links to the projects, on narrow screens too', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');

    const link = page.locator('.nav a[href="/#projects"]');
    await expect(link).toHaveText('Projects');
    await expect(link).toBeVisible();
  });
});

test.describe('the playlists page', () => {
  test('lists every playlist, with videos and a link to its own page', async ({ page }) => {
    const missing = [];
    page.on('response', (r) => r.status() >= 400 && missing.push(`${r.status()} ${r.url()}`));

    await page.goto('/playlists/', { waitUntil: 'networkidle' });

    const sections = page.locator('.plist');
    expect(await sections.count()).toBeGreaterThan(3);

    const first = sections.first();
    await expect(first.locator('.plist__title')).not.toBeEmpty();
    expect(await first.locator('.card').count()).toBeGreaterThan(0);
    await expect(first.locator('a.btn')).toHaveAttribute('href', /^\/playlists\/[a-z0-9-]+\/$/);

    expect(missing).toEqual([]);
  });

  // The order is configured in src/lib/site.json because YouTube exposes none.
  // If it silently stopped being applied the page would still look fine, just
  // with the wrong things at the top.
  test('honours the configured order', async ({ page }) => {
    await page.goto('/playlists/');
    const titles = await page.locator('.plist__title').allInnerTexts();

    // Read the same configuration the build read, rather than restating it.
    const { playlists } = JSON.parse(readFileSync('src/lib/site.json', 'utf8'));
    const configured = playlists.order.filter(
      (entry) => titles.some((t) => t.trim() === entry),
    );

    expect(configured.length).toBeGreaterThan(1);
    expect(titles.slice(0, configured.length).map((t) => t.trim())).toEqual(configured);
  });

  test('gives each playlist its own page', async ({ page }) => {
    await page.goto('/playlists/');

    const href = await page.locator('.plist a.btn').first().getAttribute('href');
    const expected = await page.locator('.plist').first().locator('.plist__count').innerText();

    await page.goto(href, { waitUntil: 'networkidle' });

    await expect(page.locator('h1')).not.toBeEmpty();
    await expect(page.locator('.plist__crumb a')).toHaveAttribute('href', '/playlists/');
    await expect(page.locator('a.btn--primary')).toHaveAttribute(
      'href', /youtube\.com\/playlist\?list=/);

    // The detail page shows the whole playlist, not the four-card preview.
    const shown = await page.locator('.card').count();
    expect(shown).toBe(Number(expected.split(' ')[0]));
  });

  // A playlist with nothing renderable would be a heading over an empty row.
  // JSX collapses whitespace between expressions, which silently glues a
  // number to the word before it ("grouped into22 playlists"). It renders,
  // it builds, and only a human reading the page catches it.
  test('has no digits jammed against words', async ({ page }) => {
    await page.goto('/playlists/');
    const text = await page.locator('main, .page-head').allInnerTexts();

    expect(text.join(' ')).not.toMatch(/[a-z]\d/);
  });

  test('shows no empty playlist', async ({ page }) => {
    await page.goto('/playlists/');

    const counts = await page.locator('.plist').evaluateAll(
      (sections) => sections.map((s) => s.querySelectorAll('.card').length));

    expect(counts.length).toBeGreaterThan(0);
    expect(counts.every((n) => n > 0)).toBe(true);
  });

  test('is reachable from the homepage', async ({ page }) => {
    await page.goto('/');
    await page.locator('[data-panel=watch] a[href="/playlists/"]').first().click();
    await expect(page.locator('h1')).toHaveText('Playlists');
  });
});

/** A 1x1 transparent PNG, so the AMML mod icons never need the network. */
const PIXEL = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64');

export async function stubRegistryIcons(page) {
  await page.route('https://alaydriem.github.io/**', (route) =>
    route.fulfill({ status: 200, contentType: 'image/png', body: PIXEL }));
}

test.describe('the project pages', () => {
  test.beforeEach(async ({ page }) => {
    await stubRegistryIcons(page);
  });

  test('the Bedrock Voice Chat page links to the product, the guide and the Discord server', async ({ page }) => {
    await page.goto('/projects/bedrock-voice-chat/');

    await expect(page.locator('h1')).toHaveText('Bedrock Voice Chat');
    await expect(page.locator('.plist__crumb a')).toHaveAttribute('href', '/#projects');
    await expect(page.locator('.proj-facts a.btn')).toHaveAttribute('href', /bedrockvoicechat\.com/);
    // Scoped to the facts panel: the install video can also be a card in the
    // Videos grid below.
    const links = page.locator('.proj-facts__links');
    await expect(links.locator('a[href="https://discord.gg/CdtchD5zxr"]')).toHaveCount(1);
    await expect(links.locator('a[href*="GG5qEaBgEOk"]')).toHaveCount(1);
    expect(await page.locator('.proj-features li').count()).toBe(4);
  });

  test('the AMML page lists every mod from the registry, in order', async ({ page }) => {
    const { amml, mods } = JSON.parse(readFileSync('data/amml-registry.json', 'utf8'));
    await page.goto('/projects/amml/');

    await expect(page.locator('.proj-version')).toHaveText(`v${amml.version}`);
    const cards = page.locator('.modcard');
    await expect(cards).toHaveCount(mods.length);
    await expect(cards.first()).toContainText('Always installed');

    const headless = cards.filter({ hasText: 'Headless Input' });
    await expect(headless).toContainText('Optional');
    await expect(headless).toHaveAttribute('href', /^https:\/\/github\.com\/alaydriem\//);
    await expect(cards.last()).toContainText('Optional');
  });

  test('the AMML page has its links, and no player or modder cards yet', async ({ page }) => {
    await page.goto('/projects/amml/');

    await expect(page.locator('.proj-head a.btn--accent'))
      .toHaveAttribute('href', 'https://github.com/alaydriem/amml/releases/latest');
    await expect(page.locator('a[href="https://discord.gg/G24cYEfWXv"]'))
      .toHaveText('Get AMML notifications on Discord');
    await expect(page.locator('.path')).toHaveCount(0);
    await expect(page.locator('.proj-head__meta')).toHaveText(/^For Minecraft Bedrock · Windows x64 · \d+ mods$/);
  });

  // The page can be hours behind the registry, so it never names a game
  // version: it would be wrong for part of every day a release lands.
  test('the AMML page names no game version', async ({ page }) => {
    await page.goto('/projects/amml/');
    const text = await page.locator('body').innerText();

    expect(text).not.toMatch(/1\.26\.\d/);
  });

  test('the AMML page uses no violet', async ({ page }) => {
    await page.goto('/projects/amml/');

    const violet = await page.evaluate(() =>
      [...document.querySelectorAll('*')]
        .filter((el) => {
          const style = getComputedStyle(el);
          return [style.backgroundColor, style.borderTopColor, style.color]
            .includes('rgb(130, 57, 216)');
        })
        .map((el) => el.className.toString() || el.tagName));

    expect(violet).toEqual([]);
  });

  test('both pages are in the sitemap', async ({ request }) => {
    const xml = await (await request.get('/sitemap.xml')).text();

    expect(xml).toContain('<loc>https://www.alaydriem.com/projects/bedrock-voice-chat/</loc>');
    expect(xml).toContain('<loc>https://www.alaydriem.com/projects/amml/</loc>');
  });

  test.describe('on narrow screens', () => {
    test.use({ viewport: { width: 390, height: 844 } });

    for (const path of ['/projects/bedrock-voice-chat/', '/projects/amml/']) {
      test(`${path} does not scroll sideways`, async ({ page }) => {
        await page.goto(path);

        const overflows = await page.evaluate(
          () => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1);
        expect(overflows).toBe(false);
      });
    }
  });
});

test.describe('the segmented control', () => {
  test('switches panels and writes the hash', async ({ page }) => {
    await page.goto('/');

    await expect(page.locator('[data-panel=watch]')).toBeVisible();
    await expect(page.locator('[data-panel=tools]')).toBeHidden();

    await page.locator('[data-tab=tools]').click();

    await expect(page.locator('[data-panel=tools]')).toBeVisible();
    await expect(page.locator('[data-panel=watch]')).toBeHidden();
    expect(page.url()).toContain('#tools');
  });

  test('opens the tab named in the hash on load', async ({ page }) => {
    await page.goto('/#tools');

    await expect(page.locator('[data-panel=tools]')).toBeVisible();
    await expect(page.locator('[data-tab=tools]')).toHaveAttribute('aria-selected', 'true');
  });

  test('moves between tabs with arrow keys, and focus follows', async ({ page }) => {
    await page.goto('/');

    await page.locator('[data-tab=watch]').focus();
    await page.keyboard.press('ArrowRight');

    await expect(page.locator('[data-tab=tools]')).toBeFocused();
    await expect(page.locator('[data-panel=tools]')).toBeVisible();

    // Wrapping: one more step returns to the first tab.
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('[data-tab=watch]')).toBeFocused();
  });

  test('shows the configured rows in the Watch panel', async ({ page }) => {
    await page.goto('/');

    const rows = page.locator('[data-panel=watch] .plist');
    await expect(rows.locator('.plist__title')).toHaveText([
      'Latest videos',
      'The Best Survival Builds',
      'Bedrock Voice Chat',
    ]);

    const counts = await rows.evaluateAll(
      (sections) => sections.map((s) => s.querySelectorAll('.card').length));
    expect(counts.every((n) => n > 0 && n <= 4)).toBe(true);
  });

  test('keeps livestreams and shorts out of the rows that exclude them', async ({ page }) => {
    const { playlists } = JSON.parse(readFileSync('data/youtube.json', 'utf8'));
    const idsOf = (title) => playlists.find((p) => p.title === title)?.videoIds ?? [];
    const livestreams = new Set(idsOf('Previous Livestreams'));
    const shorts = new Set(idsOf('Shorts'));

    await page.goto('/');

    const rowIds = await page.locator('[data-panel=watch] .plist').evaluateAll(
      (sections) => sections.map((s) => [...s.querySelectorAll('a.card')]
        .map((a) => new URL(a.href).searchParams.get('v'))));

    // Rows are Latest, Best Survival Builds, Bedrock Voice Chat (see above).
    const [latest, , bvc] = rowIds;
    expect(latest.some((id) => livestreams.has(id) || shorts.has(id))).toBe(false);
    expect(bvc.some((id) => shorts.has(id))).toBe(false);
  });

  test('paints the starfield behind the Watch panel', async ({ page }) => {
    await page.goto('/');

    await expect(page.locator('.sky')).toHaveAttribute('aria-hidden', 'true');
    expect(await page.locator('.sky rect').count()).toBeGreaterThan(0);
    await expect(page.locator('.segs')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  });
});

test.describe('the live upgrade', () => {
  /** Points the client at a mocked payload and runs it. */
  async function runLiveCheck(page) {
    await page.evaluate(() => {
      document.querySelector('meta[name="live-status-url"]').content = '/api/live';
      window.__initLiveStatus();
    });
  }

  // The endpoint is a Cloudflare Worker route, so it is absent from any static
  // build: local dev, `astro preview`, and this suite's own server. The hero
  // must stay pinned rather than break — the same path as any network failure.
  //
  // Routed explicitly rather than relying on the file being missing, so the
  // test states the condition it is testing instead of depending on the
  // server's behaviour, and so it overrides the beforeEach stub.
  test('stays pinned when the endpoint is missing, as it is in any static build',
    async ({ page }) => {
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));

      const statuses = [];
      page.on('response', (r) => r.url().includes('/api/live') && statuses.push(r.status()));

      await page.route('**/api/live*', (route) =>
        route.fulfill({ status: 404, contentType: 'text/plain', body: 'Not found' }));

      await page.goto('/', { waitUntil: 'networkidle' });

      // It really did try, so this is not passing by never having asked.
      expect(statuses.length).toBeGreaterThan(0);
      expect(statuses.every((s) => s >= 400)).toBe(true);

      await expect(page.locator('[data-hero]')).toHaveAttribute('data-live', 'false');
      await expect(page.locator('[data-pinned-block]')).toBeVisible();
      await expect(page.locator('[data-live-block]')).toBeHidden();
      expect(errors).toEqual([]);
    });

  test('makes no request at all when no url is configured', async ({ page }) => {
    const requests = [];
    page.on('request', (r) => r.url().includes('/api/live') && requests.push(r.url()));

    // networkidle, not the default load: the page's own startup check fires
    // asynchronously, and clearing the array while that request is still in
    // flight let it land afterwards and be blamed on the re-init below. That
    // raced roughly one run in three.
    await page.goto('/', { waitUntil: 'networkidle' });
    expect(requests.length).toBeGreaterThan(0); // the startup check really ran

    requests.length = 0;

    // Emptying the meta is what an empty liveStatusUrl in src/lib/site.json
    // produces, so this is the shipped "feature off" path.
    await page.evaluate(() => {
      document.querySelector('meta[name="live-status-url"]').content = '';
      window.__initLiveStatus();
    });

    // Proving a negative needs a window. The client issues its fetch within a
    // frame plus a zero-delay timeout, so anything it was going to send has
    // been sent well inside this.
    await page.waitForTimeout(500);

    expect(requests).toEqual([]);
  });

  // Going live takes the hero over rather than editing it in place. An earlier
  // version asserted the box never moved, which was true and produced a live
  // state indistinguishable from a badly written hero.
  test('takes the hero over, with the stream embedded', async ({ page }) => {
    await mockLive(page, { ...LIVE_PAYLOAD, heartbeatAt: new Date().toISOString() });
    await page.goto('/');

    await runLiveCheck(page);

    await expect(page.locator('[data-hero]')).toHaveAttribute('data-live', 'true');

    // The pinned hero is gone, not merely recoloured.
    await expect(page.locator('[data-pinned-block]')).toBeHidden();
    await expect(page.locator('[data-live-block]')).toBeVisible();
    // And the next-stream line with it: there is no next one during this one.
    await expect(page.locator('[data-schedule]')).toBeHidden();

    await expect(page.locator('[data-live-title]')).toHaveText('Cathedral roof, night four');
    await expect(page.locator('[data-live-cta]'))
      .toHaveAttribute('href', 'https://twitch.tv/alaydriem');
    await expect(page.locator('[data-live-viewers]')).toContainText('1,204');

    // The player is framed from an allowlisted host with the page's own
    // hostname as parent, which Twitch requires or it refuses to play.
    const src = await page.locator('[data-live-player]').getAttribute('src');
    expect(src).toMatch(/^https:\/\/player\.twitch\.tv\/\?channel=alaydriem&/);
    expect(src).toContain(`parent=${new URL(page.url()).hostname}`);
  });

  // Offline is the case that is true almost all of the time, and it is the one
  // that must never move: the takeover is only ever swapped in after a real
  // response says a stream is running.
  test('does not move the pinned hero when the answer is offline', async ({ page }) => {
    await mockLive(page, { live: false });
    await page.goto('/', { waitUntil: 'networkidle' });

    const hero = page.locator('[data-hero]');
    const before = await hero.boundingBox();

    await runLiveCheck(page);
    await page.waitForTimeout(300);

    const after = await hero.boundingBox();
    expect(after.height).toBe(before.height);
    expect(after.width).toBe(before.width);
  });

  test('stays pinned when the heartbeat is stale', async ({ page }) => {
    const stale = new Date(Date.now() - 10 * 60 * 1000).toISOString();
    await mockLive(page, { ...LIVE_PAYLOAD, heartbeatAt: stale });
    await page.goto('/');

    await runLiveCheck(page);

    await expect(page.locator('[data-hero]')).toHaveAttribute('data-live', 'false');
    await expect(page.locator('[data-pinned-block]')).toBeVisible();
    await expect(page.locator('[data-live-block]')).toBeHidden();
    await expect(page.locator('[data-live-player]')).not.toHaveAttribute('src', /./);
  });

  test('stays pinned when the payload is rubbish', async ({ page }) => {
    await mockLive(page, { nonsense: true });
    await page.goto('/');

    await runLiveCheck(page);

    await expect(page.locator('[data-hero]')).toHaveAttribute('data-live', 'false');
  });
});

test.describe('narrow viewports', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('the copy stays left aligned and the page does not scroll sideways', async ({ page }) => {
    await page.goto('/');

    // Narrow, the copy fills the hero. Right-aligning a paragraph that has no
    // photograph to step aside for only makes it harder to read.
    await expect(page.locator('.hero__copy'))
      .toHaveCSS('text-align', 'start');

    const overflows = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1);
    expect(overflows).toBe(false);
  });
});

test.describe('without JavaScript', () => {
  test.use({ javaScriptEnabled: false });

  test('every panel is visible and the control is hidden', async ({ page }) => {
    await page.goto('/');

    await expect(page.locator('[data-panel=watch]')).toBeVisible();
    await expect(page.locator('[data-panel=tools]')).toBeVisible();
    await expect(page.locator('.segs__bar')).toBeHidden();

    // Each panel keeps its own heading when there is no tab to name it.
    await expect(page.locator('.panel__heading')).toHaveCount(2);
  });

  test('the stream schedule shows the week in the streamer’s zone', async ({ page }) => {
    await page.goto('/');

    const line = page.locator('[data-schedule]');
    await expect(line.locator('[data-schedule-label]')).toHaveText('Streams');
    await expect(line.locator('[data-schedule-when]')).toHaveText(/\d{1,2}:\d{2} [AP]M CT$/);
    await expect(line.locator('[data-schedule-what]')).toHaveText(/^(Sun|Mon|Tue|Wed|Thu|Fri|Sat)/);
  });
});

test.describe('the stream schedule', () => {
  // A fixed clock and zone, so "Tonight" is a fact rather than a coincidence.
  // Sunday 2pm in Chicago; the data is real, so only the form is asserted.
  test.use({ timezoneId: 'America/New_York' });

  test.beforeEach(async ({ page }) => {
    await page.clock.install({ time: new Date('2026-10-11T19:00:00Z') });
  });

  test('upgrades to the next stream in the reader’s zone', async ({ page }) => {
    await page.goto('/');

    const line = page.locator('[data-schedule]');
    await expect(line.locator('[data-schedule-label]')).toHaveText(/^(Next stream|On the schedule now)$/);
    await expect(line.locator('[data-schedule-when]'))
      .toHaveText(/^(Tonight|Today|Tomorrow|\w+day|\w{3}, \w{3} \d+) · \d{1,2}:\d{2} [AP]M E[SD]T$/);
    await expect(line.locator('[data-schedule-what]')).not.toBeEmpty();
  });

  test('offers the calendar feed, and Google Calendar for where webcal does nothing', async ({ page }) => {
    await page.goto('/');

    const links = page.locator('.hero__next-links a');
    await expect(links.first()).toHaveAttribute('href', /^webcal:\/\/api\.twitch\.tv\/helix\/schedule\/icalendar\?broadcaster_id=\d+$/);
    await expect(links.nth(1)).toHaveAttribute('href', /^https:\/\/calendar\.google\.com\/calendar\/r\?cid=webcal%3A%2F%2F/);
  });

  test('the upgrade changes text, not height', async ({ page, browser }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    await expect(page.locator('[data-schedule-label]')).not.toHaveText('Streams');
    const upgraded = await page.locator('[data-schedule]').boundingBox();

    const plain = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 390, height: 844 } });
    const before = await plain.newPage();
    await before.goto(page.url());
    const summary = await before.locator('[data-schedule]').boundingBox();
    await plain.close();

    expect(upgraded.height).toBe(summary.height);
  });
});

// These 266 URLs were published by the old site and are indexed. They must keep
// working and hand their equity to YouTube, which is where the site wants
// people anyway.
//
// The stubs are fetched rather than rendered: a "0; url=" meta refresh fires
// before any assertion could run, so a rendered page would be YouTube's, not
// ours. Reading the response is also what a crawler does.
test.describe('video URLs', () => {
  function attr(html, pattern) {
    return html.match(pattern)?.[1];
  }

  test('still resolve, and redirect to the video', async ({ request }) => {
    const slug = anyVideoSlug();
    const response = await request.get(`/videos/${slug}/`);
    expect(response.status()).toBe(200);

    const html = await response.text();
    const canonical = attr(html, /<link rel="canonical" href="([^"]+)"/);
    const refresh = attr(html, /<meta http-equiv="refresh" content="([^"]+)"/);
    const robots = attr(html, /<meta name="robots" content="([^"]+)"/);

    expect(canonical).toMatch(/^https:\/\/www\.youtube\.com\/watch\?v=.+/);
    expect(refresh).toBe(`0; url=${canonical}`);

    // noindex keeps the stub itself out of the index; follow keeps the link
    // through to the video counted.
    expect(robots).toBe('noindex, follow');

    // The visible fallback, for anything that ignores a meta refresh.
    expect(html).toContain(`<a href="${canonical}"`);
  });

  // Hugo lowercased the URL segment; YouTube ids are case-sensitive. If the
  // redirect target were derived from the path, every mixed-case id would point
  // at a video that does not exist.
  test('redirect using the original id casing, not the lowercased path', async ({ request }) => {
    const slugs = readdirSync('dist/videos', { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => e.name);

    let differedInCase = 0;

    for (const slug of slugs.slice(0, 40)) {
      const html = await (await request.get(`/videos/${slug}/`)).text();
      const canonical = attr(html, /<link rel="canonical" href="([^"]+)"/);
      const id = new URL(canonical).searchParams.get('v');

      expect(id.toLowerCase()).toBe(slug);
      if (id !== slug) differedInCase += 1;
    }

    // Some of the sample must actually differ in case, or this would pass on an
    // all-lowercase sample without proving anything.
    expect(differedInCase).toBeGreaterThan(0);
  });

  // Every one of these returned 200 on the Hugo site. Migrating a build system
  // is exactly when URLs disappear quietly, so they are asserted rather than
  // assumed.
  test('every URL the old site published still resolves', async ({ request }) => {
    const legacy = ['/', '/index.xml', '/sitemap.xml', '/robots.txt',
      '/videos/', '/categories/', '/tags/'];

    const broken = [];
    for (const path of legacy) {
      const response = await request.get(path);
      if (response.status() !== 200) broken.push(`${response.status()} ${path}`);
    }

    expect(broken).toEqual([]);
  });

  test('the feed is well formed and points at YouTube', async ({ request }) => {
    const xml = await (await request.get('/index.xml')).text();

    expect(xml).toContain('<rss version="2.0"');
    expect(xml).toContain('<atom:link href="https://www.alaydriem.com/index.xml"');
    expect((xml.match(/<item>/g) ?? []).length).toBeGreaterThan(10);

    // Every link goes to YouTube: the feed drives to the channel, not back to
    // a page on this site.
    const links = [...xml.matchAll(/<link>([^<]+)<\/link>/g)].map((m) => m[1]);
    expect(links.slice(1).every((l) => l.startsWith('https://www.youtube.com/watch?v='))).toBe(true);
  });

  test('every video in the data has a stub', async () => {
    const { videos } = JSON.parse(readFileSync('data/youtube.json', 'utf8'));
    const slugs = new Set(readdirSync('dist/videos', { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => e.name));

    const missing = videos.map((v) => v.id.toLowerCase()).filter((id) => !slugs.has(id));
    expect(missing).toEqual([]);
  });
});
