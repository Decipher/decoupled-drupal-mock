import { fileURLToPath } from 'node:url'
import { loadDump } from 'decoupled-drupal-mock/node'

/** The folder of this preset. */
export const dir = fileURLToPath(new URL('./dump/', import.meta.url))

/** Reads the preset, verified against its manifest. */
export const load = () => loadDump(dir)

export default load
