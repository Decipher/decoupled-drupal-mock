#!/usr/bin/env -S node --experimental-strip-types
// A script of this repository: writes the files of each preset's package from the template that `pack` uses. It must not
// touch a preset's recordings or its README.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { COMMAND_MODE, ENGINE, packageFiles } from './pack/template.ts'
import type { PackageFacts, PackageFiles } from './pack/template.ts'

const REPOSITORY = 'https://github.com/Decipher/decoupled-drupal-mock'

/** The names of the presets of a repository, as their directories have them. */
export const presetsIn = (root: string): string[] => readdirSync(join(root, 'presets')).filter((name) => existsSync(join(root, 'presets', name, 'package.json'))).sort()

/**
 * The files of a preset's package.
 *
 * @param preset - Its directory under `presets/`.
 * @param given - Its package.json, for what the preset has of its own. Changesets writes the version and the range there.
 */
export const presetFiles = (preset: string, given: string): PackageFiles => {
  const { version, description, keywords, peerDependencies } = JSON.parse(given) as PackageFacts & { peerDependencies: Record<string, string> }
  return packageFiles({
    kind: 'preset',
    name: `${ENGINE}-${preset}`,
    version,
    description,
    keywords,
    engine: peerDependencies[ENGINE]!,
    license: 'GPL-2.0-or-later',
    more: {
      repository: { type: 'git', url: `git+${REPOSITORY}.git`, directory: `presets/${preset}` },
      homepage: `${REPOSITORY}#readme`,
      bugs: { url: `${REPOSITORY}/issues` },
    },
  })
}

/**
 * Writes the files of every preset.
 *
 * @param root - The root of the repository.
 * @returns The presets.
 */
export const writePresetFiles = (root: string): string[] => {
  const presets = presetsIn(root)
  for (const preset of presets) {
    const dir = join(root, 'presets', preset)
    for (const [file, text] of Object.entries(presetFiles(preset, readFileSync(join(dir, 'package.json'), 'utf8')))) writeFileSync(join(dir, file), text, file === 'bin.js' ? { mode: COMMAND_MODE } : {})
  }
  return presets
}

/* c8 ignore start */
if (process.argv[1]?.endsWith('preset-files.ts')) console.log(`Wrote the package files of ${writePresetFiles(process.cwd()).join(', ')}.`)
/* c8 ignore stop */
