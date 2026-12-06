import { describe, expect, it, vi } from 'vitest';
import {
  buildRegistryData,
  compareVersions,
  fetchRegistryData,
  orderMods,
  pickModVersion,
  trimMod,
} from '../scripts/lib/registry.js';

import registry from './fixtures/registry/registry.json' with { type: 'json' };
import names from './fixtures/registry/names.json' with { type: 'json' };
import modmanager from './fixtures/registry/mods/@amml__modmanager.json' with { type: 'json' };
import zoom from './fixtures/registry/mods/@alaydriem__zoom.json' with { type: 'json' };
import peek from './fixtures/registry/mods/@alaydriem__peek.json' with { type: 'json' };
import headless from './fixtures/registry/mods/@alaydriem__headless-input.json' with { type: 'json' };
import toggles from './fixtures/registry/mods/@alaydriem__toggles.json' with { type: 'json' };

const BASE = 'https://registry.test';
const DOCS = [modmanager, zoom, peek, headless, toggles];

/** Answers by exact URL, so a request for anything unexpected fails loudly. */
function fakeFetch(overrides = {}) {
  const routes = new Map([
    [`${BASE}/registry.json`, registry],
    [`${BASE}/names.json`, names],
    ...DOCS.map((doc) => [`${BASE}/mods/${doc.id}.json`, doc]),
  ]);
  return vi.fn(async (url) => {
    if (url in overrides) return overrides[url];
    if (!routes.has(url)) throw new Error(`unexpected url: ${url}`);
    return { ok: true, status: 200, json: async () => routes.get(url) };
  });
}

describe('compareVersions', () => {
  it('compares each part as a number, not as text', () => {
    expect(compareVersions('26.63.10', '26.63.8')).toBeGreaterThan(0);
    expect(compareVersions('26.62.0', '26.63.4')).toBeLessThan(0);
    expect(compareVersions('26.63.4', '26.63.4')).toBe(0);
  });
});

describe('pickModVersion', () => {
  it('picks the newest version built for the current API', () => {
    expect(pickModVersion(zoom.versions, 3)).toBe('26.63.8');
    expect(pickModVersion(zoom.versions, 2)).toBe('26.63.4');
  });

  // The registry mixes API 2 and 3. Showing an API 2 build next to an API 3
  // launcher would point people at a version it cannot load.
  it('gives no version when nothing matches the current API', () => {
    expect(pickModVersion(peek.versions, 3)).toBeNull();
  });
});

describe('trimMod', () => {
  it('keeps only what the page shows', () => {
    expect(trimMod(zoom, 3, BASE)).toEqual({
      id: '@alaydriem/zoom',
      title: 'Zoom',
      summary: zoom.listing.summary,
      icon: `${BASE}/icons/@alaydriem/zoom.png`,
      href: zoom.listing.homepage,
      core: false,
      default: true,
      version: '26.63.8',
    });
  });

  it('falls back to the source link, and to no icon, when the listing has neither', () => {
    const mod = trimMod(toggles, 3, BASE);
    expect(mod.icon).toBeNull();
    expect(mod.href).toBe(toggles.listing.source);
  });

  it('falls back to the GitHub repo when there is no source link either', () => {
    const bare = { ...toggles, listing: { ...toggles.listing, source: undefined } };
    expect(trimMod(bare, 3, BASE).href).toBe(`https://github.com/${toggles.repo}`);
  });
});

describe('orderMods', () => {
  it('puts core mods first, then defaults by title, then optional mods', () => {
    const ids = orderMods(DOCS.map((doc) => trimMod(doc, 3, BASE))).map((m) => m.id);
    expect(ids).toEqual([
      '@amml/modmanager',
      '@alaydriem/peek',
      '@alaydriem/toggles',
      '@alaydriem/zoom',
      '@alaydriem/headless-input',
    ]);
  });
});

describe('buildRegistryData', () => {
  it('takes the AMML version from the first release in the registry', () => {
    const data = buildRegistryData(registry, DOCS, BASE);
    expect(data.amml).toEqual({ version: registry.amml.versions[0].version, apiVersion: 3 });
    expect(data.mods).toHaveLength(5);
  });

  // No timestamps or hashes, so an unchanged registry writes a byte-identical
  // file and the refresh job has nothing to commit.
  it('carries nothing that changes when the mods do not', () => {
    const text = JSON.stringify(buildRegistryData(registry, DOCS, BASE));
    expect(text).not.toContain('published');
    expect(text).not.toContain('sha256');
    expect(text).not.toContain('game_versions');
  });
});

describe('fetchRegistryData', () => {
  it('reads the registry, the names list and each mod document', async () => {
    const fetchImpl = fakeFetch();
    const data = await fetchRegistryData(fetchImpl, BASE);

    expect(data).toEqual(buildRegistryData(registry, DOCS, BASE));
    expect(fetchImpl).toHaveBeenCalledTimes(2 + DOCS.length);
  });

  it('fails as a whole when one mod document is missing', async () => {
    const fetchImpl = fakeFetch({
      [`${BASE}/mods/@alaydriem/peek.json`]: { ok: false, status: 404, json: async () => ({}) },
    });
    await expect(fetchRegistryData(fetchImpl, BASE)).rejects.toThrow(/404/);
  });
});
