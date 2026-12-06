/**
 * Reads the AMML registry into data/amml-registry.json.
 *
 * The registry's paged index (index/api-<n>/) returns 404, so this reads the
 * names list and then one document per mod. Those carry every field the page
 * shows. Any failed request fails the whole read: a partial list would look
 * complete on the page, and a thrown error keeps the last good file.
 *
 * The output holds no timestamps, hashes or asset URLs. An unchanged registry
 * then writes a byte-identical file, and the refresh job commits nothing.
 */

export const REGISTRY_BASE = 'https://alaydriem.github.io/amml-registry';

/**
 * @typedef {{
 *   id: string, title: string, summary: string, icon: string | null,
 *   href: string, core: boolean, default: boolean, version: string | null
 * }} Mod
 * @typedef {{ amml: { version: string, apiVersion: number }, mods: Mod[] }} RegistryData
 */

/** "26.63.10" > "26.63.8": each part is a number, not text. */
export function compareVersions(a, b) {
  const pa = String(a).split('.').map(Number);
  const pb = String(b).split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

/**
 * The newest version built for the current launcher's API. Null when there is
 * none: an older build would not load, so it is not worth showing.
 *
 * @param {{ version: string, api_version: number }[]} versions
 * @param {number} apiVersion
 * @returns {string | null}
 */
export function pickModVersion(versions, apiVersion) {
  const matching = (versions ?? [])
    .filter((v) => v.api_version === apiVersion)
    .map((v) => v.version)
    .sort(compareVersions);
  return matching.at(-1) ?? null;
}

/** @returns {Mod} */
export function trimMod(doc, apiVersion, base) {
  const { listing = {} } = doc;
  return {
    id: doc.id,
    title: listing.title ?? doc.id,
    summary: listing.summary ?? '',
    icon: listing.icon ? `${base}/${listing.icon}` : null,
    href: listing.homepage || listing.source || `https://github.com/${doc.repo}`,
    core: Boolean(doc.core),
    default: Boolean(doc.default),
    version: pickModVersion(doc.versions, apiVersion),
  };
}

/** Core first, then installed-by-default, then optional; by title inside each. */
export function orderMods(mods) {
  const group = (mod) => (mod.core ? 0 : mod.default ? 1 : 2);
  return [...mods].sort((a, b) => group(a) - group(b) || a.title.localeCompare(b.title));
}

/** @returns {RegistryData} */
export function buildRegistryData(registry, docs, base) {
  const latest = registry?.amml?.versions?.[0];
  if (!latest) throw new Error('The registry lists no AMML version');

  return {
    amml: { version: latest.version, apiVersion: latest.api_version },
    mods: orderMods(docs.map((doc) => trimMod(doc, latest.api_version, base))),
  };
}

async function getJson(fetchImpl, url) {
  const response = await fetchImpl(url);
  if (!response.ok) throw new Error(`${url} returned ${response.status}`);
  return response.json();
}

/** @returns {Promise<RegistryData>} */
export async function fetchRegistryData(fetchImpl, base = REGISTRY_BASE) {
  const registry = await getJson(fetchImpl, `${base}/registry.json`);
  const names = await getJson(fetchImpl, `${base}/names.json`);
  const ids = (names.rows ?? []).map((row) => row[0]);
  const docs = await Promise.all(ids.map((id) => getJson(fetchImpl, `${base}/mods/${id}.json`)));
  return buildRegistryData(registry, docs, base);
}
