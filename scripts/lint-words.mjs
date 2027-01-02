/**
 * Fail if a page for users has an old word for a snapshot, or for making one.
 *
 * An agency records a site into a snapshot, and a preset is a snapshot that this project publishes. The pages used to
 * say dump, crawl, build and oracle for the same things, so a reader met four words for one.
 *
 * Code is not read: a name that stays, such as `loadDump`, `dump/` or `build.json`, goes in backticks. Neither is the
 * address of a link, nor an HTML tag or comment.
 *
 * "Build" is also what a developer does to a frontend and what compiles a package. So it is refused only where it can
 * be told to mean a recording: as a noun with an article, as the owner or the doer of something, or with a snapshot as
 * what is built. A sentence that gets past these patterns is for the reviewer.
 */

import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { trackedFiles } from './lint-private-refs.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

/** The pages that somebody who uses the packages reads. A new page under `docs/` is one, unless it is named below. */
const PAGES = [/^README\.md$/, /^docs\/.*\.md$/, /^(?:packages|presets)\/[^/]+\/README\.md$/, /^examples\/README\.md$/]

/** The page for changing the recorder. It keeps the words that its code has. */
const CONTRIBUTOR = ['docs/recorder.md']

/** The page for recording the presets, where the recorded requests are the oracle that the tests go by. */
const NAMES_THE_ORACLE = ['docs/preset-guide.md']

const ARTICLE = String.raw`(?:the|an?|each|every|this|that|its|your|one|old|new|earlier|last|fresh|first)`

const ORACLE = { pattern: /\boracles?\b/gi, use: 'recorded requests' }

const OLD = [
  { pattern: /\bdump(?:s|ed|ing)?\b/gi, use: 'snapshot' },
  { pattern: /\bcrawl(?:s|ed|ing|ers?)?\b/gi, use: 'record' },
  ORACLE,
  { pattern: /\bre-?(?:builds?|building|built)\b/gi, use: 'record again' },
  // The build, a build of the site, the build's own account.
  { pattern: new RegExp(String.raw`\b${ARTICLE}\s+builds?\b(?!\s+(?:step|tool|script)\b)`, 'gi'), use: 'recording' },
  { pattern: /\bbuild(?:'s|s? of)\b/gi, use: 'recording' },
  { pattern: /\bbuilds?\s+(?:records?|reads?|signs?|asks?|leaves?|writes?|director(?:y|ies)|accounts?|clients?|logs?)\b/gi, use: 'recording' },
  // Building a snapshot.
  { pattern: /\b(?:build|builds|built|building)\s+(?:(?:an?|the|your|this|each|every|our)\s+)?(?:presets?|snapshots?|recordings?|overlays?)\b/gi, use: 'record' },
]

/** The same length of nothing, so that a line keeps its number. */
const blank = (text) => text.replace(/[^\n]/g, ' ')

/** A page without its code, the addresses of its links, and its HTML tags and comments. */
export const proseOf = (text) => text
  .replace(/<!--[\s\S]*?-->/g, blank)
  .replace(/^([ \t]*)(`{3,}|~{3,})[^\n]*\n[\s\S]*?^[ \t]*\2[ \t]*$/gm, blank)
  .replace(/(`+)(?!`)(?:(?!\n[ \t]*\n)[\s\S])*?[^`]\1(?!`)/g, blank)
  .replace(/\]\([^)\s]*\)/g, blank)
  .replace(/https?:\/\/[^\s)>"]+/g, blank)
  .replace(/<\/?[a-z][^>]*>/gi, blank)

/**
 * The old words of a page, each with its line and the word to use.
 *
 * @param text - The page.
 * @param mayNameOracle - Whether the page may say oracle.
 */
export function findOldWords(text, mayNameOracle = false) {
  const prose = proseOf(text)
  const lineOf = (index) => prose.slice(0, index).split('\n').length
  const found = OLD.filter((rule) => !mayNameOracle || rule !== ORACLE)
    .flatMap(({ pattern, use }) => [...prose.matchAll(pattern)].map((match) => ({ at: match.index, end: match.index + match[0].length, word: match[0].replace(/\s+/g, ' '), use })))
    .sort((a, b) => a.at - b.at || b.end - a.end)
  // One phrase can fit two patterns, and is told once.
  return found.filter((hit, index) => !found.slice(0, index).some((earlier) => earlier.end > hit.at)).map(({ at, word, use }) => ({ line: lineOf(at), word, use }))
}

/** Whether a tracked file is a page for users. */
export const isUserPage = (file) => PAGES.some((pattern) => pattern.test(file)) && !CONTRIBUTOR.includes(file)

export function lintWords(root = ROOT) {
  const pages = trackedFiles(root).filter(isUserPage)
  // The check passes on nothing at all when the pages move, so that is a failure too.
  if (!pages.length) return ['No page for users was found, so nothing was checked.']
  return pages.flatMap((file) => findOldWords(readFileSync(path.join(root, file), 'utf8'), NAMES_THE_ORACLE.includes(file))
    .map(({ line, word, use }) => `${file}:${line}: "${word}". Say "${use}"`))
}

export function main(root = ROOT) {
  const problems = lintWords(root)
  if (problems.length > 0) {
    console.error(
      [
        '',
        'These pages use an old word for a snapshot, or for making one:',
        '',
        ...problems.map((problem) => `  ${problem}`),
        '',
        'The terms are in the README. A name in the code, such as `loadDump`, goes in backticks.',
        '',
      ].join('\n')
    )
    process.exit(1)
  }
  console.log('The pages for users have no old word for a snapshot.')
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  // The tests run the real command against a repository of their own.
  main(process.argv[2] ? path.resolve(process.argv[2]) : ROOT)
}
