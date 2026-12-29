// Checks a value against the part of JSON Schema that schema.json uses.
// It must not know any key of the config: schema.json is the only list of them.

/** The part of JSON Schema the validator reads. */
export interface Schema {
  $schema?: string
  title?: string
  description?: string
  deprecated?: boolean
  type?: 'object' | 'array' | 'string' | 'boolean' | 'number' | 'integer'
  /** The least a number may be. */
  minimum?: number
  /** The most a number may be. */
  maximum?: number
  enum?: Array<string | boolean>
  /** Refuses an empty string. */
  minLength?: 1
  required?: string[]
  properties?: Record<string, Schema>
  /** `false` to refuse a key `properties` does not have, or the schema of each one. */
  additionalProperties?: false | Schema
  items?: Schema
  allOf?: Schema[]
  /** One of these holds. When none does, the problems are those of the last one for a value of that type, or of the last. */
  anyOf?: Schema[]
  /** Names of one setting, as `{ required: [name] }` each, with the name to use first. Exactly one is given. The description says what is wrong when the first is there and holds something else. */
  oneOf?: Array<Schema & { required: [string] }>
  /** What a value may not be: a type, or an object with two keys that are not given together. They are two names of one setting, with the name to use first, unless the schema has a description that says otherwise. */
  not?: Schema & { required?: [string, string] }
}

type Fields = Record<string, unknown>
type Check = (value: unknown, schema: Schema, path: string) => string[]

const isFields = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value)

const typeOf = (value: unknown): string => value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value

/** A type as a message names it. */
const NAMES: Record<string, string> = { object: 'an object', array: 'a list', string: 'a string', boolean: 'true or false', number: 'a number', integer: 'a whole number', fraction: 'a fraction', null: 'null' }

/** Whether a value is of a type. JSON has no type of its own for a whole number. */
const isOf = (value: unknown, type: string): boolean => type === 'integer' ? Number.isInteger(value) : typeOf(value) === type

/** What a value of the wrong type is named. A number is wrong for a whole number only when it is a fraction. */
const wrongOf = (value: unknown, type: string): string => NAMES[type === 'integer' && typeof value === 'number' ? 'fraction' : typeOf(value)]!

const at = (path: string, key: string): string => path ? `${path}.${key}` : key

/**
 * What is wrong with a config that has both names of a setting.
 *
 * @param path - Where the object with the two keys is. Empty for the whole config.
 * @param names - The name to use, then the old one.
 */
export const twoNames = (path: string, [name, old]: string[]): string => `\`${at(path, old!)}\` and \`${at(path, name!)}\` are two names of one setting. Keep \`${at(path, name!)}\`.`

/** How many letters to add, drop or change to turn one word into the other. */
const distance = (a: string, b: string): number => {
  let row = Array.from({ length: b.length + 1 }, (_, index) => index)
  for (let i = 1; i <= a.length; i++) {
    const next = [i]
    for (let j = 1; j <= b.length; j++) next.push(Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1)))
    row = next
  }
  return row[b.length]!
}

/** The known key a misspelt one is closest to, or none when a third of its letters or more would have to change. */
const closest = (key: string, known: string[]): string | undefined => {
  const ranked = known.map((name) => ({ name, away: distance(key.toLowerCase(), name.toLowerCase()) })).sort((a, b) => a.away - b.away)
  return ranked[0] && ranked[0].away <= Math.max(1, Math.floor(key.length / 3)) ? ranked[0].name : undefined
}

/** One check for each keyword. A message names the key and what it should hold, and never the value, as it may be a secret. */
const CHECKS: Record<string, Check> = {
  enum: (value, schema, path) => schema.enum!.some((item) => item === value) ? [] : [`\`${path}\` must be ${schema.enum!.map((item) => JSON.stringify(item)).join(' or ')}.`],
  minLength: (value, _schema, path) => value === '' ? [`\`${path}\` must not be empty.`] : [],
  minimum: (value, schema, path) => typeof value === 'number' && value < schema.minimum! ? [`\`${path}\` must be ${schema.minimum} or more.`] : [],
  maximum: (value, schema, path) => typeof value === 'number' && value > schema.maximum! ? [`\`${path}\` must be ${schema.maximum} or less.`] : [],
  required: (value, schema, path) => isFields(value) ? schema.required!.filter((key) => !Object.hasOwn(value, key)).map((key) => `\`${at(path, key)}\` is required.`) : [],
  properties: (value, schema, path) => isFields(value) ? Object.entries(schema.properties!).flatMap(([key, item]) => Object.hasOwn(value, key) ? validate(value[key], item, at(path, key)) : []) : [],
  additionalProperties: (value, schema, path) => {
    if (!isFields(value)) return []
    const known = Object.keys(schema.properties || {})
    const item = schema.additionalProperties
    return Object.keys(value).filter((key) => !known.includes(key)).flatMap((key) => {
      if (item) return validate(value[key], item, at(path, key))
      const near = closest(key, known.filter((name) => !Object.hasOwn(value, name)))
      return [`\`${at(path, key)}\` is not a known key.${near ? ` Did you mean \`${at(path, near)}\`?` : ''}`]
    })
  },
  items: (value, schema, path) => Array.isArray(value) ? value.flatMap((item, index) => validate(item, schema.items!, `${path}[${index}]`)) : [],
  allOf: (value, schema, path) => schema.allOf!.flatMap((item) => validate(value, item, path)),
  anyOf: (value, schema, path) => {
    const problems = schema.anyOf!.map((item) => validate(value, item, path))
    if (problems.some((found) => !found.length)) return []
    return problems[schema.anyOf!.findLastIndex(({ type }) => type && isOf(value, type))] ?? problems.at(-1)!
  },
  oneOf: (value, schema, path) => {
    if (!isFields(value)) return []
    const given = schema.oneOf!.filter((item) => !validate(value, item, path).length).map((item) => item.required[0])
    const name = schema.oneOf![0]!.required[0]
    if (!given.length) return [schema.description && Object.hasOwn(value, name) ? schema.description : `\`${at(path, name)}\` is required.`]
    return given.length > 1 ? [twoNames(path, given)] : []
  },
  not: (value, schema, path) => {
    const { type, required } = schema.not!
    if (validate(value, schema.not!, path).length) return []
    if (!required) return [`\`${path}\` must not be ${NAMES[type!]}.`]
    const [name, other] = required
    return [schema.description ? `\`${at(path, name)}\` and \`${at(path, other)}\` cannot both be given. ${schema.description}` : twoNames(path, [name, other])]
  },
}

/** Every keyword that decides whether a value is valid. A schema with any other would not be checked in full. */
export const KEYWORDS = ['type', ...Object.keys(CHECKS)]

/**
 * Checks a value against a schema.
 *
 * @param value - The value, as parsed from JSON.
 * @param schema - The schema.
 * @param path - Where the value is in the whole, such as `drush.bin`. Empty for the whole.
 * @returns A line for each problem, or none for a valid value.
 */
export const validate = (value: unknown, schema: Schema, path = ''): string[] => {
  // A value of the wrong type has no other problem worth a line.
  if (schema.type && !isOf(value, schema.type)) return [`${path ? `\`${path}\`` : 'The config'} must be ${NAMES[schema.type]}, not ${wrongOf(value, schema.type)}.`]
  return Object.entries(CHECKS).flatMap(([keyword, check]) => Object.hasOwn(schema, keyword) ? check(value, schema, path) : [])
}
