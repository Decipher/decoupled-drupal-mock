/** What a command does when whatever reads its output stops reading, as `head -1` does after one line. */

import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { PassThrough } from 'node:stream'
import { describe, expect, it } from 'vitest'
import { allowClosed } from '../src/commands/progress'
import { createPrompter } from '../src/wizard/prompt'

const CLI = resolve(import.meta.dirname, '../src/cli.ts')

/** Starting a process that strips types takes seconds on a busy machine. */
const SLOW = 60_000

/** Runs the command as a process and closes one of its pipes before it writes. Gives its exit code and what the other pipe got. */
const runClosed = async (closed: 'stdout' | 'stderr', args: string[]): Promise<{ code: number | null, other: string }> => {
  const child = spawn(process.execPath, ['--experimental-strip-types', '--no-warnings', CLI, ...args], { stdio: ['ignore', 'pipe', 'pipe'] })
  child[closed].destroy()
  let other = ''
  child[closed === 'stdout' ? 'stderr' : 'stdout'].on('data', (chunk) => { other += String(chunk) })
  return new Promise((done) => { child.on('close', (code) => { done({ code, other }) }) })
}

/** A small snapshot that `check` finds something in, and says on standard error that its recorded requests are not there. */
const snapshot = (): string => {
  // In a folder of its own, as the recorded requests are looked for in each folder next to it.
  const dir = join(mkdtempSync(join(tmpdir(), 'closed-')), 'dump')
  mkdirSync(dir)
  writeFileSync(join(dir, 'manifest.json'), '{"files":{},"oracle":{"reads.json.gz":"x"},"note":"sam@planted.test"}')
  return dir
}

describe('a command whose output nobody reads any more', () => {
  it.each([
    ['--help', 0, () => ['--help']], ['--version', 0, () => ['--version']], ['check', 0, () => ['check', snapshot()]],
    ['a check that fails', 3, () => ['check', snapshot(), '--strict']], ['diff', 0, () => { const same = snapshot(); return ['diff', same, same] }],
  ])('ends %s without a stack trace, with the exit code %i it has anyway', async (_, code, args) => {
    const ended = await runClosed('stdout', args())
    expect(ended.code, ended.other).toBe(code)
    expect(ended.other).not.toMatch(/EPIPE|^\s+at /m)
  }, SLOW)

  it('ends the same way when standard error is closed', async () => {
    expect(await runClosed('stderr', ['check', '/nowhere/at-all'])).toEqual({ code: 1, other: '' })
    const { code, other } = await runClosed('stderr', ['check', snapshot()])
    expect(code).toBe(0)
    expect(other).toContain('Look at each of these')
  }, SLOW)

  it('still fails at any other error of the stream', () => {
    const stream = allowClosed(new PassThrough())
    expect(() => stream.emit('error', Object.assign(new Error('gone'), { code: 'EPIPE' }))).not.toThrow()
    expect(() => stream.emit('error', Object.assign(new Error('full'), { code: 'ENOSPC' }))).toThrow('full')
  })

  it('stops at a question that nobody can see', async () => {
    const output = allowClosed(new PassThrough())
    const prompter = createPrompter(new PassThrough(), output)
    const asked = prompter.ask('Name: ')
    output.emit('error', Object.assign(new Error('gone'), { code: 'EPIPE' }))
    await expect(asked).rejects.toThrow('The output was closed, so `init` stopped.')
    await expect(prompter.askSecret('Secret: ')).rejects.toThrow('The output was closed')
  })
})
