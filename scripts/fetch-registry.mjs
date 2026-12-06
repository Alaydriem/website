/**
 * Writes data/amml-registry.json from the AMML registry. The logic lives in
 * lib/registry.js; this file only touches the network and the filesystem,
 * which is why it has no tests.
 *
 * No key needed: the registry is a public GitHub Pages site.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { fetchRegistryData } from './lib/registry.js';

const ROOT = resolve(import.meta.dirname, '..');

const data = await fetchRegistryData(fetch);

// Same rule as the other fetches. An empty list is far more likely to be a
// bad response than a registry with no mods, and failing here keeps the last
// good file.
if (data.mods.length === 0) {
  throw new Error('Refusing to write an empty mod list');
}

mkdirSync(resolve(ROOT, 'data'), { recursive: true });
writeFileSync(
  resolve(ROOT, 'data/amml-registry.json'),
  `${JSON.stringify(data, null, 2)}\n`,
);

console.log(`Wrote ${data.mods.length} mods (AMML ${data.amml.version}) to data/amml-registry.json`);
