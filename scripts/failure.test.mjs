import { spawnSync } from 'node:child_process'
import { expect, it } from 'vitest'
import { failureOf } from './scale/failure.mjs'

const node = (code) => spawnSync(process.execPath, ['-e', code], { encoding: 'utf8' })

it('finds no failure in a command that ended well, whatever it printed', () => {
  expect(failureOf(node('console.error("a notice")'))).toBeUndefined()
})

it('gives the exit code of a command that failed, with what it printed', () => {
  expect(failureOf(node('console.error("no database"); process.exitCode = 3'))).toBe('exit code 3\nno database\n')
})

it('says why a command did not start', () => {
  expect(failureOf(spawnSync('no-such-command', [], { encoding: 'utf8' }))).toContain('ENOENT')
})

it('names the signal that stopped a command', () => {
  expect(failureOf(node('process.kill(process.pid, "SIGTERM"); setTimeout(() => {}, 5000)'))).toBe('stopped by SIGTERM')
})
