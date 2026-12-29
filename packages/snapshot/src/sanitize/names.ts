// How the rules match the names of types and fields. It only compares strings.

/**
 * Whether a name fits a pattern. `*` stands for any run of characters, and for none.
 *
 * @param pattern - A name, or a pattern such as `node--*`.
 * @param name - The name to try.
 */
export const matches = (pattern: string, name: string): boolean => {
  const [first, ...rest] = pattern.split('*')
  const last = rest.pop()
  if (last === undefined) return pattern === name
  if (!name.startsWith(first!) || !name.endsWith(last) || name.length < first!.length + last.length) return false
  // Each part in the middle is taken where it is first found, which leaves the most room for the next.
  let at = first!.length
  for (const part of rest) {
    const found = name.indexOf(part, at)
    if (found < 0) return false
    at = found + part.length
  }
  return at <= name.length - last.length
}

/**
 * A field's name in the form the built-in rules use. JSON:API Extras can publish `field_work_email` as `fieldWorkEmail`,
 * and Commerce API writes `-` for `_`.
 *
 * @param name - The name the site gives the field.
 */
export const plainName = (name: string): string => name
  .replace(/^drupal_internal__/, '')
  .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
  .replace(/-/g, '_')
  .toLowerCase()

/** Whether a key can be the name of a type or a field in Drupal. In a document of a module's own a key can be anything. */
export const isMachineName = (key: string): boolean => /^[\w-]+$/.test(key)
