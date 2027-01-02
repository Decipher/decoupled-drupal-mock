/** Finished snapshots written from a map of their files, for the commands that work from a folder alone. */

import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { expect, vi } from 'vitest'
import { main } from '../src/cli'

export type Files = Record<string, unknown>

/** What a manifest of a test has unless the test gives another. */
export const MANIFEST = { preset: 's', format: 1, origin: 'https://drupal.invalid', built: '2026-01-01T00:00:00.000Z', languages: { en: '' }, defaultLanguage: 'en', drupal: { core: '11.5.1', profile: 'minimal', modules: {} } }

const writeAll = (folder: string, files: Files): Record<string, string> => Object.fromEntries(Object.entries(files).map(([file, body]) => {
  const text = Buffer.from(typeof body === 'string' ? body : JSON.stringify(body))
  const bytes = file.endsWith('.gz') ? gzipSync(text) : text
  mkdirSync(dirname(join(folder, file)), { recursive: true })
  writeFileSync(join(folder, file), bytes)
  return [file, createHash('sha256').update(bytes).digest('hex')]
}))

/**
 * Writes a snapshot, with the hash of each file in its manifest.
 *
 * @param files - The files of the snapshot, by their path there.
 * @param manifest - Keys over the ones of `MANIFEST`.
 * @param recordings - The files of the recorded requests.
 * @param beside - The folder the recorded requests are in, beside the snapshot.
 * @returns The folder of the snapshot.
 */
export const finished = (files: Files = {}, manifest: Files = {}, recordings: Files = {}, beside = 'dump.oracle'): string => {
  const dir = mkdtempSync(join(tmpdir(), 'finished-'))
  const oracle = writeAll(join(dir, beside), recordings)
  writeAll(join(dir, 'dump'), { 'manifest.json': { ...MANIFEST, files: writeAll(join(dir, 'dump'), files), ...(Object.keys(oracle).length ? { oracle } : {}), ...manifest } })
  return join(dir, 'dump')
}

/** Runs a command line on finished snapshots, where any request is a failure. */
export const runOn = async (...argv: string[]) => {
  const fetched = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('sent'))
  const out: string[] = []
  const err: string[] = []
  const never = (): never => { throw new Error('called') }
  const code = await main(argv, {}, { stdout: (line) => out.push(line), stderr: (line) => err.push(line), drush: never, crawl: never })
  expect(fetched).not.toHaveBeenCalled()
  fetched.mockRestore()
  return { code, out, err, text: out.join('\n') }
}
