/** Where `verify`, `diff` and `check` look for the recorded requests of a snapshot. */

import { chmodSync, cpSync, mkdirSync, mkdtempSync, readFileSync, renameSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { recordingsOf } from '../src/compare/folder'
import { finished, runOn } from './finished'

const READS = 'reads.json.gz'
const HELLO = { status: 200, headers: { 'content-type': 'application/json' }, body: { hello: 1 } }
/** A snapshot whose recorded requests are in a folder of the given name, beside it. */
const snapshot = (beside: string): string => finished({ 'recorded/routes.json.gz': { 'GET /hello': HELLO } }, {}, { [READS]: [{ request: '/hello', ...HELLO }] }, beside)
const NOWHERE = 'No reads.json.gz with the hash its manifest lists is in `dump.oracle`, in `oracle` or in another folder next to the snapshot.'
const SEVERAL = 'More than one folder next to the snapshot has its reads.json.gz, so none was taken: copy, kept. Rename the one to use to `dump.oracle`.'

describe('the recorded requests of a snapshot', () => {
  it.each(['dump.oracle', 'oracle', 'reads'])('are found in `%s` by every command', async (beside) => {
    const dump = snapshot(beside)
    expect(await runOn('verify', dump)).toMatchObject({ code: 0, err: [], out: ['Recorded requests: 1', 'Answered as the site did: 1'] })
    expect(await runOn('check', dump)).toMatchObject({ code: 0, err: [], out: expect.arrayContaining(['Files checked: 3']) })
    const { err, text } = await runOn('diff', dump, dump, '--format', 'json')
    expect({ err, notCompared: (JSON.parse(text) as { notCompared: string[] }).notCompared }).toEqual({ err: [], notCompared: [] })
  })

  it('are taken from the first of the two fixed places, however many other folders have them', async () => {
    const dump = snapshot('dump.oracle')
    for (const name of ['oracle', 'copy', 'kept']) cpSync(`${dump}.oracle`, join(dirname(dump), name), { recursive: true })
    expect((await runOn('verify', dump)).code).toBe(0)
  })

  it('are not taken when two other folders have them, and each command names the folders', async () => {
    const dump = snapshot('kept')
    cpSync(join(dirname(dump), 'kept'), join(dirname(dump), 'copy'), { recursive: true })
    expect(await runOn('verify', dump)).toMatchObject({ code: 1, out: [], err: [`${dump} has recorded requests that cannot be replayed. ${SEVERAL}`] })
    expect(await runOn('check', dump)).toMatchObject({ code: 0, err: [`Not checked: the recorded requests. ${SEVERAL}`] })
    const lone = finished()
    const compared = await runOn('diff', lone, dump)
    expect(compared).toMatchObject({ code: 0, err: [`Not compared: the recorded requests of ${dump}. ${SEVERAL}`] })
    expect(compared.text).toContain('recorded requests')
  })

  it('are said to be missing with the three places that were looked in, when only another snapshot has some', async () => {
    const dump = snapshot('elsewhere')
    writeFileSync(join(dirname(dump), 'elsewhere', READS), gzipSync('[]'))
    expect(await runOn('verify', dump)).toMatchObject({ code: 1, out: [], err: [`${dump} has recorded requests that cannot be replayed. ${NOWHERE}`] })
    expect((await runOn('check', dump)).err).toEqual([`Not checked: the recorded requests. ${NOWHERE}`])
    expect((await runOn('diff', dump, finished())).err).toEqual([`Not compared: the recorded requests of ${dump}. ${NOWHERE}`])
  })

  it('are found past what is unreadable or no folder of recordings', async () => {
    const dump = snapshot('reads')
    const at = (...names: string[]): string => join(dirname(dump), ...names)
    writeFileSync(at('a-file'), 'x')
    mkdirSync(at('b-empty'))
    mkdirSync(at('c-folder', READS), { recursive: true })
    for (const name of ['d-closed', 'e-closed-file']) {
      mkdirSync(at(name))
      writeFileSync(at(name, READS), 'x')
    }
    chmodSync(at('d-closed'), 0)
    chmodSync(at('e-closed-file', READS), 0)
    try {
      expect(await runOn('verify', dump)).toMatchObject({ code: 0, err: [] })
    } finally {
      chmodSync(at('d-closed'), 0o700)
    }
  })

  it('are looked for in the direct siblings alone, and through no link', async () => {
    const dump = snapshot('reads')
    const beside = dirname(dump)
    const outside = mkdtempSync(join(tmpdir(), 'outside-'))
    renameSync(join(beside, 'reads'), join(outside, 'reads'))
    symlinkSync(join(outside, 'reads'), join(beside, 'linked-folder'))
    mkdirSync(join(beside, 'linked-file'))
    symlinkSync(join(outside, 'reads', READS), join(beside, 'linked-file', READS))
    cpSync(join(outside, 'reads'), join(beside, 'deep', 'reads'), { recursive: true })
    cpSync(join(outside, 'reads'), join(dump, 'reads'), { recursive: true })
    expect((await runOn('verify', dump)).err).toEqual([`${dump} has recorded requests that cannot be replayed. ${NOWHERE}`])
  })

  it('are not looked for by a name that is a path', () => {
    const dump = snapshot('reads')
    const { oracle } = JSON.parse(readFileSync(join(dump, 'manifest.json'), 'utf8')) as { oracle: Record<string, string> }
    expect(recordingsOf(dump, { oracle })).toEqual([{ file: READS, path: join(dirname(dump), 'reads', READS), several: [] }])
    const file = `../reads/${READS}`
    expect(recordingsOf(dump, { oracle: { [file]: oracle[READS]! } })).toEqual([{ file, several: [] }])
  })
})
