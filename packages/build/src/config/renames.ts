// The keys that have a new name. A config may use either, and the rest of the package reads the old one.

/** Each old key and its new name. */
export const RENAMES = { preset: 'name', auth: 'access', oracleFile: 'requests' } as const

/**
 * Names the old keys a config uses.
 *
 * @param config - A valid config.
 * @returns A line for each old key, with the name to use.
 */
export const renamed = (config: Record<string, unknown>): string[] =>
  Object.entries(RENAMES).filter(([old]) => Object.hasOwn(config, old))
    .map(([old, name]) => `\`${old}\` is now \`${name}\`${old === 'auth' ? ', with `"level": "administrator"`' : ''}. The old name still works.`)

/**
 * Gives a config the keys the package reads.
 *
 * @param config - A valid config, with old keys or new ones.
 * @returns The config with each new name replaced by its old one. A config of old keys comes back as it is.
 */
export const withOldKeys = (config: Record<string, unknown>): Record<string, unknown> => {
  const olds = new Map<string, string>(Object.entries(RENAMES).map(([old, name]) => [name, old]))
  return Object.fromEntries(Object.entries(config).map(([key, value]) => {
    if (key !== 'access') return [olds.get(key) ?? key, value]
    // An administrator is the only level that is named, and `auth` always meant one.
    const { level: _level, ...client } = value as Record<string, unknown>
    return ['auth', client]
  }))
}
