// The files of a package that serves a snapshot, as text: its package.json, the entry that loads it, the types of that
// and the command. It must not read or write a file, or know where a snapshot came from.

/** The package of the engine, which every package here has as its peer. */
export const ENGINE = 'decoupled-drupal-mock'

/** The mode of `bin.js`, so that a shell can run it from the folder too. */
export const COMMAND_MODE = 0o755

/** What tells one package from another. */
export interface PackageFacts {
  /** What its comments call it. A preset is a snapshot that this project publishes. */
  kind: 'preset' | 'snapshot'
  name: string
  version: string
  description: string
  keywords: string[]
  /** The range of engines that read the snapshot. */
  engine: string
  license: string
  /** The folders it has besides the snapshot. */
  folders?: string[]
  /** Whether npm refuses to publish it. */
  private?: true
  /** The keys that go last, such as where it is published to. */
  more?: Record<string, unknown>
}

/** The files that a package has by their names, apart from its snapshot. */
export type PackageFiles = Record<string, string>

const commandOf = ({ name, kind }: PackageFacts): string => `#!/usr/bin/env node
import { fileURLToPath } from 'node:url'
import { presetCommand } from '${ENGINE}/cli'
import { dir } from './index.js'

// \`npx ${name} [options]\` serves this ${kind}, with the options \`${ENGINE} serve\` takes.
// \`start\`, \`status\` and \`stop\` run it in the background.
await presetCommand(dir, process.argv.slice(2), fileURLToPath(import.meta.url))
`

const entryOf = ({ kind }: PackageFacts): string => `import { fileURLToPath } from 'node:url'
import { loadDump } from '${ENGINE}/node'

/** The folder of this ${kind}. */
export const dir = fileURLToPath(new URL('./dump/', import.meta.url))

/** Reads the ${kind}, verified against its manifest. */
export const load = () => loadDump(dir)

export default load
`

const TYPES = `import type { Dump } from '${ENGINE}'

export declare const dir: string
export declare const load: () => Dump
export default load
`

/** A package.json. The order of its keys is the one of the presets. */
const manifestOf = ({ name, version, description, keywords, engine, license, folders = [], private: isPrivate, more = {} }: PackageFacts): Record<string, unknown> => ({
  name,
  version,
  ...(isPrivate ? { private: true } : {}),
  description,
  keywords,
  type: 'module',
  // npm removes a command with a leading `./` when it publishes.
  bin: 'bin.js',
  exports: { '.': { types: './index.d.ts', import: './index.js' }, './package.json': './package.json' },
  files: ['bin.js', 'index.js', 'index.d.ts', 'dump', ...folders],
  peerDependencies: { [ENGINE]: engine },
  license,
  engines: { node: '>=16' },
  ...more,
})

/**
 * Writes out the files of a package that has its snapshot in `dump/`.
 *
 * @param facts - What tells the package from another.
 */
export const packageFiles = (facts: PackageFacts): PackageFiles => ({
  'package.json': `${JSON.stringify(manifestOf(facts), null, 2)}\n`,
  'bin.js': commandOf(facts),
  'index.js': entryOf(facts),
  'index.d.ts': TYPES,
})
