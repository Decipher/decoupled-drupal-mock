// The hash that tells one policy from another. Two snapshots with the same one kept and replaced by the same rules. It is
// made from the rules alone, and must not take in a value of the site.
import { createHash } from 'node:crypto'
import type { Policy } from './policy.ts'

/** Some pairs in the order of their names. */
const sorted = <T>(pairs: Array<[string, T]>): Array<[string, T]> => [...pairs].sort(([a], [b]) => a < b ? -1 : 1)

/**
 * The hash of a policy. The order of the config's keys does not change it. The order of the built-in table does, as the
 * first row that fits a type is used. The notes beside its rows decide nothing, so they are left out.
 *
 * @param policy - The rules, or none where nothing is sanitized.
 */
export const policyHash = (policy: Policy | undefined): string => {
  const rules = policy ? {
    profile: 'default',
    types: sorted(policy.types),
    fields: sorted(policy.fields.map(({ rule, action }) => [rule, action])),
    users: { keep: policy.users.keep, named: [...new Set(policy.users.named)].sort((a, b) => a - b), anonymise: policy.users.anonymise },
    files: { hashNames: policy.files.hashNames },
    unreferenced: policy.unreferenced,
    unreferencedRevisions: policy.unreferencedRevisions,
    defaults: policy.defaults.map(({ types, action, kind, shapes }) => ({ types, action, kind, shapes })),
  } : { profile: 'off' }
  return createHash('sha256').update(JSON.stringify(rules)).digest('hex')
}
