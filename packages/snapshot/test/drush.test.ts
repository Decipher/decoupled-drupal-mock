import { mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createIdentities, drushRunner } from '../src/site/drush'
import { SiteError } from '../src/site/errors'

const TASK = 'testing'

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
    expect(drushRunner(at)("print 'a b';", TASK)).toBe(`2|php-eval|print 'a b';|${at.cwd}`)
  })

  it('names the site before the command, as drush would otherwise choose one itself', () => {
    expect(drushRunner({ ...site('echo "$#|$1|$2|$3"'), uri: 'http://b.test' })('print 1;', TASK)).toBe('3|--uri=http://b.test|php-eval|print 1;')
  })

  it('returns the last line, after any notice before it', () => {
    expect(drushRunner(site('echo " [notice] first"; echo ok; echo'))('', TASK)).toBe('ok')
    expect(drushRunner(site(':'))('', TASK)).toBe('')
  })

  it('fails with what it was doing, how drush ended and what it said', () => {
    const failing = (body: string) => () => drushRunner(site(body))('print 1;', TASK)
    expect(failing('echo out; echo broken >&2; exit 3')).toThrow(new SiteError('drush failed while testing (exit status 3).\nbroken'))
    expect(failing('exit 1')).toThrow(new SiteError('drush failed while testing (exit status 1).'))
    expect(failing('kill -9 $$')).toThrow(new SiteError('drush failed while testing (SIGKILL).'))
    expect(() => drushRunner({ bin: '/none/drush', cwd: '/' })('print 1;', TASK)).toThrow(new SiteError('drush failed while testing (ENOENT).'))
  })

  it.each([
    ['an account', { accounts: [{ name: 'ann', password: 'hush' }], consumers: [] }, 'creating the account ann'],
    ['a consumer', { accounts: [], consumers: [{ clientId: 'app', secret: 'hush', grants: [] }] }, 'creating the consumer app'],
  ])('leaves the secret of %s out of the error, also when drush prints the script', (_, identities, task) => {
    const drush = drushRunner(site('echo "$2"; echo "In $2 at line 1" >&2; exit 1'))
    let scripts = ''
    expect(() => { createIdentities((script, doing) => { scripts += script; return drush(script, doing) }, identities) }).toThrow(new SiteError(`drush failed while ${task} (exit status 1).\nIn <script> at line 1`))
    expect(scripts).toContain('hush')
  })

  it('leaves PHP\'s stack trace out of the error, as it quotes what each function was given', () => {
    const trace = [
      " [error]  Error: broken in eval() (line 1 of /site/PhpCommands.php) #0 /site/PhpPassword.php(39): check('hush', NULL)",
      '#1 [internal function]: evaluate(\'$p = "hush"; no...\', Array)',
      '#2 {main}',
      'after #3',
    ]
    const drush = drushRunner(site(`cat >&2 <<'END'\n${trace.join('\n')}\nEND\nexit 1`))
    expect(() => drush('print 1;', TASK)).toThrow(new SiteError('drush failed while testing (exit status 1).\n[error]  Error: broken in eval() (line 1 of /site/PhpCommands.php)\nafter #3'))
  })

  it('says which drush to require when the site has Drush 15, whichever way it prints its notice', () => {
    const unsupported = new Error('The site has Drush 15, which this tool does not support yet. Require drush/drush:^13 in the site, and record again.')
    const notice = "echo 'Instead of calling drush, call dr. See https://example.com/drush-15'"
    // As 15.0.1 does it.
    expect(() => drushRunner(site(`${notice} >&2; exit 1`))('', TASK)).toThrow(unsupported)
    expect(() => drushRunner(site(notice))('', TASK)).toThrow(unsupported)
  })
})
