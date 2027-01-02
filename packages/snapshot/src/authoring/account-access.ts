/**
 * What each account of `accountAccess` may read. It signs the account in, reads the types and the recorded routes again
 * as it, and keeps what differs from a visitor's. It signs each account out before the next.
 */

import type { Access, Dump, Identities } from 'decoupled-drupal-mock'
import { ConfigError } from '../exit.ts'
import { accessOf } from '../record/access.ts'
import { apart, CACHED } from '../record/cache.ts'
import type { RecordContext } from '../record/context.ts'
import { scrub } from '../record/exclude.ts'
import { withoutToken } from '../record/requests.ts'
import { keyOf } from '../record/routes.ts'
import { SiteError } from '../site/errors.ts'
import { passwordOf } from './sessions.ts'
import type { Sessions } from './sessions.ts'

/** Records each route that answers an account apart from a visitor, and gives how many did. */
const readRoutes = async ({ client, recorded, asked, exclusion, cache }: RecordContext, name: string, id: string, cookie: string): Promise<number> => {
  let own = 0
  for (const path of asked) {
    const key = keyOf(path)
    const visitor = recorded[key]
    const answer = apart(scrub(withoutToken(await client.get(path, { cookie }, CACHED)), exclusion), cache)
    if (answer.status === 401 && visitor?.status !== 401) throw new SiteError(`GET ${path} answered 401 to ${name}: its session ended before the recording was done with it.`)
    // A view's display that refuses is not recorded, for an account as for a visitor.
    if (visitor ? visitor.status !== 403 && visitor.status === answer.status && JSON.stringify(visitor.body) === JSON.stringify(answer.body) : answer.status !== 200) continue
    recorded[`${key}#${id}`] = answer
    own++
  }
  return own
}

/**
 * Reads the site again as each account, and writes what each may read.
 *
 * @param context - The recording, once everything the administrator and a visitor read is known.
 * @param names - The accounts, by name.
 * @param identities - The accounts' passwords.
 * @param sessions - Where each is signed in.
 */
export const readAccounts = async (context: RecordContext, names: string[], identities: Identities | undefined, sessions: Sessions): Promise<void> => {
  const { options, languages, log } = context
  const accounts: NonNullable<Dump['accounts']> = {}
  for (const name of names) {
    const user = languages[options.defaultLanguage]?.resources['user--user']?.find((candidate) => (candidate.attributes as { name?: string } | undefined)?.name === name)
    if (!user) throw new ConfigError(`accountAccess names ${name}, which is no user in the snapshot.`)
    const { cookie, signOut } = await sessions.signIn(name, passwordOf(identities, name)!)
    const access: Record<string, Record<string, Access>> = {}
    for (const [langcode, reading] of Object.entries(languages)) access[langcode] = await accessOf(context, reading, { cookie })
    accounts[user.id] = access
    const own = await readRoutes(context, name, user.id, cookie)
    log(`${name}: ${Object.values(access).reduce((n, types) => n + Object.keys(types).length, 0)} types with limited access, ${own} routes answered apart from a visitor`)
    const failure = await signOut()
    if (failure) throw new SiteError(failure)
  }
  if (Object.keys(accounts).length) context.snapshot.write('accounts.json.gz', accounts)
}
