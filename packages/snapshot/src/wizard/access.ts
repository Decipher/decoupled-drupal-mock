// Tries an administrator's access before a config is written: one token, then an account as each reader gets it.
// It prints nothing, and what it gives to print has no token and no value from the site.
import type { Document, Resource } from 'decoupled-drupal-mock'
import type { RecordOptions } from '../record/context.ts'
import { checkToken } from '../record/reader.ts'
import type { SiteClient } from '../site/client.ts'

/** How many fields a reader gets of the first account that the site gives it. */
const fieldsRead = async (client: SiteClient, path: string, headers: Record<string, string>): Promise<number> => {
  const { body } = await client.get(`${path}?page%5Blimit%5D=1`, headers)
  const { data } = Object(body) as Document
  const { attributes, relationships } = Object(Array.isArray(data) ? data[0] : undefined) as Partial<Resource>
  return Object.keys({ ...attributes, ...relationships }).length
}

/** What is said of the token itself. */
const tokenLine = (client: SiteClient, asked: boolean): string => {
  if (!asked) return 'The site takes the token. It cannot be renewed, so it has to outlast the recording.'
  const seconds = client.tokenLifetime()
  return seconds === undefined ? 'The site gave a token, and did not say how long it lasts.' : `The site gave a token, which lasts ${seconds} seconds. \`record\` asks for another when one runs out.`
}

/**
 * Tries the access of a client.
 *
 * @param client - A client with credentials or a token, which has sent nothing yet.
 * @param options - The languages of the site.
 * @param users - The path of the site's accounts, where its index lists them.
 * @returns Whether it is of use as far as can be told, and what to print.
 * @throws {SiteError} When the site refuses the client or the token.
 */
export const testAccess = async (client: SiteClient, options: Pick<RecordOptions, 'languages'>, users: string | undefined): Promise<{ passed: boolean, lines: string[] }> => {
  const given = 'authorization' in client.authorized()
  await client.requestToken()
  await checkToken({ client, options, authorized: client.authorized })
  const token = tokenLine(client, !given)
  if (!users) return { passed: true, lines: [token, 'The index lists no accounts, so whether it reads more than a visitor is not known.'] }
  const own = await fieldsRead(client, users, client.authorized())
  const visitors = await fieldsRead(client, users, {})
  return own > visitors
    ? { passed: true, lines: [token, `It reads more than a visitor: ${own} fields of an account, where a visitor gets ${visitors || 'none'}.`] }
    : { passed: false, lines: [token, 'It reads no more of an account than a visitor. Check its scope on the site, and the roles of its user.'] }
}
