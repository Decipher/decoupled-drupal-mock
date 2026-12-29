// Whether two snapshots were made alike, from what their manifests say of it. It is given values and returns what it found.
import type { SnapshotBlock } from '../record/manifest.ts'
import type { Unlike } from './findings.ts'
import { same } from './sides.ts'
import type { Sides } from './sides.ts'

/** The one key of `limits` that is no type: the limits of the public files. */
const FILES = 'files'

/** The types that either snapshot has only some resources of, by the limits its manifest names. */
// No limit of a type is recorded yet. The form of these keys is set when limits for each type are added.
export const limitedTypes = ({ before, after }: Sides): string[] => [...new Set([before, after].flatMap(({ snapshot }) => Object.keys(snapshot?.limits ?? {})))].filter((type) => type !== FILES).sort()

const policyOf = ({ sanitize: { sanitized, policy } }: SnapshotBlock) => ({ sanitized, policy })

/** How the two were made differently. A first build has nothing to be held against. */
export const compareMaking = ({ before: { snapshot: from }, after: { snapshot: to }, first }: Sides): Unlike[] => {
  if (first || (!from && !to)) return []
  if (!from || !to) return [{ what: 'unknown', from: from ? 'recorded' : null, to: to ? 'recorded' : null }]
  const all: Unlike[] = [
    { what: 'access', from: from.access, to: to.access },
    { what: 'policy', from: policyOf(from), to: policyOf(to) },
    { what: 'limits', from: from.limits, to: to.limits },
    { what: 'files', from: from.files, to: to.files },
  ]
  return all.filter((entry) => !same(entry.from, entry.to))
}
