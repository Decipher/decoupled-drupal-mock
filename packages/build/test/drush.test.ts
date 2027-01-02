import { mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { drushRunner } from '../src/site/drush'

/** A site whose drush is this shell script. */
const site = (body: string): { bin: string, cwd: string } => {
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), 'drush-')))
  const bin = join(cwd, 'drush')
  writeFileSync(bin, `#!/usr/bin/env sh\n${body}\n`, { mode: 0o755 })
  return { bin, cwd }
}

describe('running PHP through drush', () => {
  it('calls php-eval with the script, in the directory the site names', () => {
    const at = site('echo "$#|$1|$2|$(pwd)"')
    expect(drushRunner(at)("print 'a b';")).toBe(`2|php-eval|print 'a b';|${at.cwd}`)
  })

  it('returns the last line, after any notice before it', () => {
    expect(drushRunner(site('echo " [notice] first"; echo ok; echo'))('')).toBe('ok')
    expect(drushRunner(site(':'))('')).toBe('')
  })

  it('fails with what drush printed and the script it ran', () => {
    expect(() => drushRunner(site('echo out; echo broken >&2; exit 1'))('print 1;')).toThrow(new Error('drush php-eval failed:\nbroken\n\nout\n\nscript: print 1;'))
  })

  it('says which drush to require when the site has Drush 15, whichever way it prints its notice', () => {
    const unsupported = new Error('The site has Drush 15, which this tool does not support yet. Require drush/drush:^13 in the site, and build again.')
    const notice = "echo 'Instead of calling drush, call dr. See https://example.com/drush-15'"
    // As 15.0.1 does it.
    expect(() => drushRunner(site(`${notice} >&2; exit 1`))('')).toThrow(unsupported)
    expect(() => drushRunner(site(notice))('')).toThrow(unsupported)
  })
})
