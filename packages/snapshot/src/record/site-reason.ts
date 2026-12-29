/** The reason that a site gives for a failure, as it may be printed. */

/** The most characters of a reason that are printed. */
const MOST = 200

/** What is not repeated of a reason, each with what takes its place. */
const HIDDEN: Array<[RegExp, string]> = [
  // A query can hold any value, and Drupal lists its arguments after it.
  [/(:\s*(SELECT|INSERT|UPDATE|DELETE|MERGE)\s|;\s*Array\b).*$/, ''],
  [/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '<address>'],
  [/\b[a-z][\w+.-]*:\/\/[^\s"'`<>)]*[^\s"'`<>).,;:]/gi, '<path>'],
  [/(?<![\w<./\\-])([a-z]:)?([\\/][\w@+~.-]+){2,}(?<!\.)/gi, '<path>'],
]

/** The words of the first error of a JSON:API answer, as the site gave them. */
export const detailOf = (body: unknown): string | undefined => {
  const { errors } = Object(body) as { errors?: Array<{ detail?: unknown } | null> }
  const detail = Array.isArray(errors) ? errors[0]?.detail : undefined
  return typeof detail === 'string' && detail.trim() ? detail : undefined
}

/**
 * The reason in an answer, on one line and without addresses, paths and queries.
 *
 * @param body - The answer's body.
 * @param mask - Takes out the values that a recording replaces.
 * @returns The reason, or nothing where the site gives none.
 */
export const reasonOf = (body: unknown, mask: (text: string) => string = (text) => text): string | undefined => {
  const detail = detailOf(body)
  if (!detail) return undefined
  const text = HIDDEN.reduce((left, [pattern, put]) => left.replace(pattern, put), detail.replace(/\s+/g, ' ').trim())
  const masked = mask(text)
  return masked.length > MOST ? `${masked.slice(0, MOST).trimEnd()}…` : masked
}

/** A reason as the end of a line that has no full stop yet. */
export const saidBy = (reason: string | undefined): string => (reason ? ` The site says: ${reason}${/[.!?…]$/.test(reason) ? '' : '.'}` : '')
