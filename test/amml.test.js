import { describe, expect, it } from 'vitest';
import { assertRegistryData, badgeFor } from '../src/lib/amml.js';

const mod = {
  id: '@alaydriem/zoom',
  title: 'Zoom',
  summary: 'Hold a key to zoom.',
  icon: null,
  href: 'https://github.com/alaydriem/amml-zoom',
  core: false,
  default: true,
  version: '26.63.8',
};
const valid = { amml: { version: '26.65.3', apiVersion: 3 }, mods: [mod] };

describe('assertRegistryData', () => {
  it('returns valid data unchanged', () => {
    expect(assertRegistryData(valid)).toBe(valid);
  });

  // The page shows its empty state for this. The fetch refuses to write it,
  // but a hand edit may, and the build must not fail on it.
  it('accepts a valid file with no mods', () => {
    const empty = { amml: { version: '1.0.0', apiVersion: 3 }, mods: [] };
    expect(assertRegistryData(empty)).toBe(empty);
  });

  it('fails on a file with no AMML version', () => {
    expect(() => assertRegistryData({})).toThrow(/data\/amml-registry\.json.*amml\.version/);
  });

  it('fails when the mods are not a list', () => {
    expect(() => assertRegistryData({ ...valid, mods: 'x' })).toThrow(/mods/);
  });

  it('fails on a mod with no link', () => {
    const { href, ...noHref } = mod;
    expect(() => assertRegistryData({ ...valid, mods: [noHref] })).toThrow(/mods\[0\]\.href/);
  });
});

describe('badgeFor', () => {
  it('names how each mod is installed', () => {
    expect(badgeFor({ ...mod, core: true })).toBe('Always installed');
    expect(badgeFor(mod)).toBe('Installed by default');
    expect(badgeFor({ ...mod, default: false })).toBe('Optional');
  });
});
