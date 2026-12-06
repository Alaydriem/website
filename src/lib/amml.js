/**
 * Reads data/amml-registry.json for the AMML page.
 *
 * Same stance as the pinned-video check: a malformed file fails the build
 * rather than publishing a broken page. A valid file with no mods is not
 * malformed; the page shows its empty state.
 */

const FILE = 'data/amml-registry.json';

function fail(field) {
  throw new Error(`${FILE} is malformed: ${field} is missing or the wrong type`);
}

/**
 * @param {any} data
 * @returns {import('../../scripts/lib/registry.js').RegistryData}
 */
export function assertRegistryData(data) {
  if (typeof data?.amml?.version !== 'string') fail('amml.version');
  if (!Array.isArray(data.mods)) fail('mods');
  data.mods.forEach((mod, i) => {
    for (const key of ['id', 'title', 'href']) {
      if (typeof mod?.[key] !== 'string') fail(`mods[${i}].${key}`);
    }
  });
  return data;
}

/** @param {{ core: boolean, default: boolean }} mod */
export function badgeFor(mod) {
  if (mod.core) return 'Always installed';
  if (mod.default) return 'Installed by default';
  return 'Optional';
}
