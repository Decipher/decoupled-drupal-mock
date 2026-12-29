/**
 * Whether a Drupal release has the fix for SA-CORE-2026-020: 10.6.24, 11.4.15, 11.5.1, 12.0.1 and later. From those,
 * JSON:API names no omitted resource unless the site turns on `jsonapi.debug`. A sorted or filtered collection leaves
 * out what the user may not view before it pages, and so does any collection of configuration.
 *
 * @param core - The release, such as `11.5.1`.
 * @returns Whether it has the fix.
 */
export const omitsQuietly = (core: string): boolean => {
  const [major = 0, minor = 0, patch = 0] = core.split(/[.-]/).map((part) => Number.parseInt(part, 10) || 0)
  // The first fixed release of each minor that had one, and the minor after which every release is fixed.
  const fixed: Record<number, { first: Record<number, number>, after: number }> = { 10: { first: { 6: 24 }, after: 6 }, 11: { first: { 4: 15, 5: 1 }, after: 5 }, 12: { first: { 0: 1 }, after: 0 } }
  const line = fixed[major]
  if (!line) return major > 12
  if (minor > line.after) return true
  const first = line.first[minor]
  return first !== undefined && patch >= first
}
