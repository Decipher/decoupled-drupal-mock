// Finds the values in a file of a finished snapshot that look personal or secret, by their shape or their key. It knows
// nothing of the site or its config. It gives the shape and the place of each, and never the value.
import { BlockList, isIP } from 'node:net'
import type { Resource } from 'decoupled-drupal-mock'
import { isSecretKey, SECRET } from './config-values.ts'
import { isFields, isResource } from './document.ts'
import { hasAddress, hasTelephone, printed } from './looks.ts'
import { routeFamily } from './sweep-body.ts'

/** What a value is found by. */
export const SHAPES = {
  address: 'Email addresses outside example.com',
  secret: 'Values under a key that names a secret',
  telephone: 'What looks like a telephone number',
  ip: 'IP addresses, apart from loopback ones and the ranges for documentation',
} as const
export type Shape = keyof typeof SHAPES

/** Told of each value that is found: its shape, and the type and field or the family of routes it is in. */
export type Hit = (shape: Shape, place: string) => void

/** What the tool writes in the place of a secret: in configuration, in a recorded request and by a `redact` rule. */
const MADE_UP = new Set([SECRET, '<token>', 'redacted'])

/** What may be an address of either version, with no other word joined to it. One of version 6 can end as one of version 4. `isIP` decides. */
const IP = /(?<![\w.:-])(?:\d{1,3}(?:\.\d{1,3}){3}(?!\.?[\w-])|(?=[a-f:]*\d)[\da-f]{0,4}(?::[\da-f]{0,4}){2,7}(?:(?:\.\d{1,3}){3}(?!\.?[\w-]))?(?![\w:]))/gi

/**
 * The addresses that are nobody's: loopback, the unspecified one, and the ranges that are kept for documentation, one of
 * which the made-up address is from. A private range is not here, as it tells of the network of a site.
 */
const UNOWNED = new BlockList()
for (const [net, prefix] of [['127.0.0.0', 8], ['0.0.0.0', 32], ['192.0.2.0', 24], ['198.51.100.0', 24], ['203.0.113.0', 24]] as const) UNOWNED.addSubnet(net, prefix, 'ipv4')
for (const [net, prefix] of [['::1', 128], ['::', 128], ['2001:db8::', 32]] as const) UNOWNED.addSubnet(net, prefix, 'ipv6')

/** The path of a drawing in HTML. Its numbers are written as `1.2.3.4` too. */
const DRAWING = /\sd=(["'])[^"']*\1/g

const hasIp = (text: string): boolean => [...text.matchAll(IP)].some(([found]) => isIP(found) > 0 && !UNOWNED.check(found, isIP(found) === 4 ? 'ipv4' : 'ipv6'))

/** The files whose keys are the names of types, fields and modules. One can be called `token`, and holds none. */
const NAMES_FILE = /^(index|access|accounts)\/|^(filters|manifest)\./

/**
 * Whether bytes that are no JSON, such as a public file, have an address in them. Only that is looked for there, as the
 * numbers of a drawing look like the rest.
 *
 * @param bytes - The bytes.
 * @returns Nothing for bytes that are no text, as those of a picture.
 */
export const textHasAddress = (bytes: Uint8Array): boolean | undefined => {
  if (bytes.includes(0)) return undefined
  try {
    return hasAddress(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
  } catch {
    return undefined
  }
}

/**
 * Finds what looks personal or secret in a JSON file of a snapshot.
 *
 * @param file - The file's path in the snapshot, or the name of a recording beside it.
 * @param body - What it holds.
 * @param prefixes - The URL prefixes of the languages.
 * @param hit - Told of each value.
 */
export const findShapes = (file: string, body: unknown, prefixes: string[], hit: Hit): void => {
  const named = NAMES_FILE.test(file)
  // The name of a type, such as `oauth2_token--oauth2_token`, is a key of each index.
  const isSecret = (key: string): boolean => !named && !key.includes('--') && isSecretKey(key)
  const text = (value: string, place: string, secret: boolean): void => {
    if (secret && value && !MADE_UP.has(value)) hit('secret', place)
    // A link has the sign of an address encoded.
    if (hasAddress(value.replaceAll('%40', '@'))) hit('address', place)
    const plain = value.replace(DRAWING, '')
    if (hasTelephone(plain)) hit('telephone', place)
    if (hasIp(plain)) hit('ip', place)
  }
  const walk = (value: unknown, place: string, secret: boolean): void => {
    if (typeof value === 'string') text(value, place, secret)
    else if (typeof value === 'number' && value !== 0 && secret) hit('secret', place)
    else if (Array.isArray(value)) for (const item of value) walk(item, place, secret)
    else if (isResource(value)) walkResource(value, secret)
    else if (isFields(value)) walkKeys(value, place, secret)
  }
  const walkKeys = (value: Record<string, unknown>, place: string, secret: boolean): void => {
    for (const [key, item] of Object.entries(value)) {
      text(key, place, false)
      walk(item, place, secret || isSecret(key))
    }
  }
  // A resource in a value of configuration can be under a key that names a secret, and its fields can have any name.
  const walkResource = ({ attributes = {}, relationships = {}, ...rest }: Resource, secret: boolean): void => {
    const type = printed(rest.type)
    const walkField = (field: string, value: unknown, names: boolean): void => {
      text(field, type, false)
      walk(value, `${type}.${printed(field)}`, secret || names)
    }
    for (const [field, value] of Object.entries(attributes)) walkField(field, value, isSecret(field))
    // A relationship can be named for a token, and holds references.
    for (const [field, value] of Object.entries(relationships)) walkField(field, value, false)
    walkKeys(rest, type, secret)
  }
  const recorded = (key: string, answer: unknown): void => {
    const family = routeFamily(key, prefixes)
    text(key, family, false)
    walk(answer, family, false)
  }

  if (file === 'recorded/routes.json.gz') for (const [key, answer] of Object.entries(Object(body) as object)) recorded(key, answer)
  else if (file === 'reads.json.gz') for (const { request, ...answer } of [body].flat() as Array<{ request: string }>) recorded(request, answer)
  else walk(body, '', false)
}
