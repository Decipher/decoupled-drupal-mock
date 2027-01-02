// The README of a packed snapshot: how to run it, and how it was made. It is given what the manifest says, and must not
// name the site or read a file.
import type { Finished } from '../compare/folder.ts'
import { sanitizedWith } from '../sanitize/report.ts'
import { commandLine } from '../version.ts'
import { ENGINE } from './template.ts'

/** What the README has besides what the manifest says. */
export interface ReadmeFacts {
  name: string
  /** The range of engines the package asks for. */
  engine: string
  /** The day it was recorded on, where the manifest has one. */
  recorded: string | undefined
  /** Whether the package has the recorded requests. */
  recordings: boolean
}

const VISITOR = 'A visitor'
const ADMINISTRATOR = 'An administrator, so it can hold content that a visitor does not get'

/** What was done to the snapshot, for whoever gets it. */
const sanitizing = ({ snapshot }: Finished['manifest']): string => snapshot?.sanitize?.sanitized === true
  ? `It was ${sanitizedWith(snapshot.sanitize.profile)}, which leaves out or replaces the personal values it knows. That is a best effort, so treat the snapshot as a copy of the site's data.`
  : '**It is not sanitized.** It can hold the site\'s private data, so give it to nobody who may not read that.'

/**
 * Writes the README.
 *
 * @param facts - What the package is.
 * @param manifest - The manifest of the snapshot.
 */
export const readmeOf = ({ name, engine, recorded, recordings }: ReadmeFacts, manifest: Finished['manifest']): string => {
  const core = manifest.drupal?.core
  const rows = [
    ...(recorded ? [['Recorded on', recorded]] : []),
    ...(manifest.snapshot?.access ? [['Read as', manifest.snapshot.access === 'visitor' ? VISITOR : ADMINISTRATOR]] : []),
    ...(core && core !== 'unknown' ? [['Drupal', core]] : []),
    ['Languages', Object.keys(manifest.languages ?? {}).join(', ')],
  ]
  return `# ${name}

A snapshot of a Drupal site. [${ENGINE}](https://www.npmjs.com/package/${ENGINE}) answers from it as the site's JSON:API did, so you can build and test a frontend without the site.

${sanitizing(manifest)}

## Try it

Install it beside the mock. If you were given a tarball, use its path in place of the name:

\`\`\`sh
npm install --save-dev "${ENGINE}@${engine}" ${name}
npx ${name} --port 3005
\`\`\`

Then point your frontend's Drupal URL at the address it prints.

## Use it in a test

\`\`\`js
import { createDrupal } from '${ENGINE}'
import snapshot from '${name}'

const drupal = createDrupal(snapshot(), { baseUrl: 'https://drupal.test' })
const response = await drupal.fetch('https://drupal.test/jsonapi')
\`\`\`

## What it is

| | |
| --- | --- |
${rows.map((row) => `| ${row.join(' | ')} |`).join('\n')}
${recordings ? `\nIt has requests with the site's own answers in \`oracle/\`. This replays them against the mock:\n\n\`\`\`sh\n${commandLine(`verify node_modules/${name}/dump`)}\n\`\`\`\n` : ''}`
}
