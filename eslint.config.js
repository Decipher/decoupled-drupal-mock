import js from '@eslint/js'
import jsdoc from 'eslint-plugin-jsdoc'
import tseslint from 'typescript-eslint'

// The boundaries of `packages/build/src`. The recorder has one module that sends requests, one that runs a process and
// one folder that writes files, so a reviewer has one place to read for each. A module named below may cross one.
const bothNames = (name) => [name, `node:${name}`]
const READS = ['existsSync', 'readFileSync', 'readdirSync', 'realpathSync']
const HTTP = ['http', 'https', 'http2'].flatMap(bothNames).map((name) => ({ name, message: 'Only src/site/client.ts sends requests. Take a SiteClient instead.' }))
const PROCESS = bothNames('child_process').map((name) => ({ name, message: 'Only src/site/drush.ts runs a process.' }))
// An import of all of `fs` is refused too, as it holds the functions that write.
const WRITES = [
  ...bothNames('fs').map((name) => ({ name, allowImportNames: READS, message: 'Only src/write/ writes files. Reads outside it use the functions allowed here.' })),
  ...bothNames('fs/promises').map((name) => ({ name, message: 'Only src/write/ writes files. Read with the synchronous functions of node:fs.' })),
]
// `require` made by hand would load any of these unseen.
const LOADERS = bothNames('module').map((name) => ({ name, message: 'Import at the top of the file, where the boundary rules can see it.' }))

const RESTRICTED_PROPERTIES = [
  { object: 'globalThis', property: 'fetch', message: 'Only src/site/client.ts sends requests. Take a SiteClient instead.' },
  { object: 'process', property: 'getBuiltinModule', message: 'Import at the top of the file, where the boundary rules can see it.' },
]

// `record` only reads the site, and an import rule sees one step of the way at a time. So nothing in the recorder may
// import what signs in, writes to the site or runs drush, whether `record` reaches it or not. The files that do so for
// the commands that write are listed below, and are banned here as well.
const AUTHORING = { group: ['**/authoring/**', '**/drush.*', '**/crawl.*', '**/author.*', '**/setup.*', '**/setup-shared.*', '**/teardown.*', '**/cli.*'], message: 'Only `author`, `setup` and `teardown` write to the site or run drush, and only `author` signs in. `record` must not reach it.' }

/**
 * The import rule of some files of `packages/build/src`. ESLint takes the last one that matches a file whole, so each
 * names every ban that still holds there.
 */
const imports = (paths, patterns = [AUTHORING]) => ({ 'no-restricted-imports': ['error', { paths: [...LOADERS, ...paths], patterns }] })

export default tseslint.config(
  { ignores: ['**/dist/**', '**/node_modules/**', 'presets/*/dump/**', '.yarn/**', 'examples/**/*.cjs', 'examples/cypress/cypress/**', 'examples/nextjs/**', 'examples/extensions/**'] },
  js.configs.recommended,
  { languageOptions: { globals: { URL: 'readonly', Buffer: 'readonly', process: 'readonly', console: 'readonly', fetch: 'readonly', Request: 'readonly', Response: 'readonly', URLSearchParams: 'readonly', Intl: 'readonly', setInterval: 'readonly' } } },
  ...tseslint.configs.strict,
  jsdoc.configs['flat/recommended-typescript'],
  {
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      '@typescript-eslint/no-non-null-assertion': 'off',
      '@typescript-eslint/no-dynamic-delete': 'off',
      // The JSDoc is the API reference: a param says what it is, and a tag is not required on every function.
      'jsdoc/require-jsdoc': 'off',
      'jsdoc/require-param': 'off',
      'jsdoc/require-returns': 'off',
      'jsdoc/require-param-description': 'error',
      'jsdoc/check-param-names': ['error', { checkDestructured: false }],
      'jsdoc/tag-lines': 'off',
    },
  },
  {
    // The engine runs on Node 16.0, and Object.hasOwn arrived in 16.9.
    files: ['packages/engine/src/**/*.ts'],
    rules: {
      'no-restricted-properties': ['error', { object: 'Object', property: 'hasOwn', message: 'Node 16.0 has no Object.hasOwn. Use hasOwn from ./own.js.' }],
    },
  },
  {
    files: ['packages/build/src/**/*.ts'],
    rules: {
      ...imports([...HTTP, ...PROCESS, ...WRITES]),
      'no-restricted-globals': ['error', { name: 'fetch', message: 'Only src/site/client.ts sends requests. Take a SiteClient instead.' }],
      'no-restricted-properties': ['error', ...RESTRICTED_PROPERTIES],
      'no-restricted-syntax': ['error', { selector: 'ImportExpression', message: 'Import at the top of the file, where the boundary rules can see it.' }],
      // Limits measured on the code as it was when they were set. They only go down: split the code that passes one.
      // The longest file was overlay.ts at 286 lines.
      'max-lines': ['error', 290],
      // The longest function was `collect` in record/pages.ts at 62 lines, leaving out dump-diff.ts below.
      'max-lines-per-function': ['error', 65],
      // The most complex was the same function at 34, leaving out dump-diff.ts below.
      complexity: ['error', 35],
    },
  },
  {
    files: ['packages/build/src/site/client.ts'],
    rules: { ...imports([...PROCESS, ...WRITES]), 'no-restricted-globals': 'off' },
  },
  {
    files: ['packages/build/src/site/drush.ts'],
    rules: imports([...HTTP, ...WRITES]),
  },
  {
    files: ['packages/build/src/write/**/*.ts'],
    rules: imports([...HTTP, ...PROCESS]),
  },
  {
    // The rules a snapshot is sanitized with. They are given every value and return one, so they reach no file or site.
    files: ['packages/build/src/sanitize/**/*.ts'],
    rules: {
      ...imports(
        [...HTTP, ...PROCESS, ...['fs', 'fs/promises'].flatMap(bothNames).map((name) => ({ name, message: 'src/sanitize/ works on what it is given. It reads and writes no file.' }))],
        [AUTHORING, { group: ['**/site/**', '**/record/**', '**/write/**', '**/commands/**'], message: 'src/sanitize/ works on what it is given. The recorder calls it, and not the other way.' }],
      ),
      // The same snapshot gives the same replacements on every run.
      'no-restricted-properties': ['error', ...RESTRICTED_PROPERTIES, ...[['Math', 'random'], ['Date', 'now']].map(([object, property]) => ({ object, property, message: 'A replacement is the same on every run. Derive it from the type, the key and the field.' }))],
    },
  },
  {
    // The commands that write to the site, and what only they run. `cli.ts` is here as it starts every command.
    files: ['cli.ts', 'crawl.ts', 'commands/author.ts', 'commands/setup.ts', 'commands/setup-shared.ts', 'commands/teardown.ts', 'authoring/**/*.ts'].map((file) => `packages/build/src/${file}`),
    rules: imports([...HTTP, ...PROCESS, ...WRITES], []),
  },
  {
    // Not the recorder. It writes overlay files, made from two finished builds.
    files: ['packages/build/src/overlay.ts'],
    rules: imports([...HTTP, ...PROCESS]),
  },
  {
    // Not the recorder but a script for this repository's pipeline. It runs git and tar to get the recordings a change
    // started from, keeps them in a temporary directory, and writes its summary to a file.
    files: ['packages/build/src/rebuild-summary.ts'],
    rules: imports(HTTP),
  },
  {
    // `summarise` was one function of 142 lines with a complexity of 85 when the limits were set. They only go down, and
    // this block goes when the function is split.
    files: ['packages/build/src/dump-diff.ts'],
    rules: { 'max-lines-per-function': ['error', 135], complexity: ['error', 78] },
  },
)
