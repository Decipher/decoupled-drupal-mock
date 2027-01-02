// Takes the secrets and the addresses out of a value of a configuration entity. Nothing else in it is replaced, as a
// machine name or a setting can be the same word as somebody's name.
import { printed } from './looks.ts'
import { plainName } from './names.ts'

/** What stands in configuration for a secret, and for an address. */
export const SECRET = '<redacted>'
const ADDRESS = 'redacted@example.com'

/** The words that make the value of a key a secret. `bypass` and `tokenize` hold one of them, and are other words. */
const SECRET_KEY = /(^|_)(pass|dsn)(_|$)|password|passwd|secret(?!ar)|credential|api_?key|private_?key|token(?!i[sz])/

/** Whether the value of a key is a secret. */
export const isSecretKey = (key: string): boolean => SECRET_KEY.test(plainName(key))

/** Whether a string is an address and nothing more. The name of an image such as `logo@2x.png` is not one. */
export const isAddress = (text: string): boolean => /^\s*[^\s@<>]+@(?!\d+x\.)[^\s@<>]+\.[^\s@<>]+\s*$/.test(text)

/** A value of configuration with its secrets taken out, and where they were. */
export interface RedactedConfig {
  value: unknown
  /** The path of each value that was replaced, by its keys. */
  paths: string[]
}

/**
 * Replaces each value under a key that names a secret, and each string that is an email address, at any depth. The value
 * keeps its JSON kind. A boolean, an empty string and null say nothing, and stay.
 *
 * @param value - The value of one attribute.
 * @param field - The attribute's name, which can name a secret too.
 */
export const redactConfig = (value: unknown, field: string): RedactedConfig => {
  const paths: string[] = []
  const at = (path: string, replacement: unknown): unknown => {
    paths.push(path)
    return replacement
  }
  const redact = (item: unknown, path: string, secret: boolean): unknown => {
    if (typeof item === 'string') return item && secret ? at(path, SECRET) : isAddress(item) ? at(path, ADDRESS) : item
    if (typeof item === 'number') return secret && item !== 0 ? at(path, 0) : item
    if (Array.isArray(item)) return item.map((one, index) => redact(one, `${path}.${index}`, secret))
    if (typeof item !== 'object' || item === null) return item
    // A key that looks personal is not repeated in the path, as that is printed.
    return Object.fromEntries(Object.entries(item).map(([key, one]) => [key, redact(one, `${path}.${key.includes('@') ? '*' : printed(key)}`, secret || isSecretKey(key))]))
  }
  return { value: redact(value, field, isSecretKey(field)), paths }
}
