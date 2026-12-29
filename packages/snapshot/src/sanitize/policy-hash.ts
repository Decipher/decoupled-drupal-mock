// The hash that tells one policy from another. Two snapshots with the same one kept and replaced by the same rules. It is
// made from the rules alone, and must not take in a value of the site.
import { createHash } from 'node:crypto'
import { FIELD_RULES } from './field-rules.ts'
import type { Policy } from './policy.ts'
import { NODE_ACCESS_PROJECTS, RULE_TABLES, settledSetting } from './unpublished.ts'

/** Some pairs in the order of their names. */
const sorted = <T>(pairs: Array<[string, T]>): Array<[string, T]> => [...pairs].sort(([a], [b]) => a < b ? -1 : 1)

/**
 * The hash of a policy. The order of the config's keys does not change it. The order of a built-in table does, as the
 * first row that fits is used. The notes beside the rows for types decide nothing, so they are left out.
 *
 * @param policy - The rules, or none where nothing is sanitized.
 * @param fieldRules - The built-in rules for fields, as plain data. A test gives others.
 */
export const policyHash = (policy: Policy | undefined, fieldRules = FIELD_RULES): string => {
  const rules = policy ? {
    profile: 'default',
    types: sorted(policy.types),
    fields: sorted(policy.fields.map(({ rule, action }) => [rule, action])),
    users: { keep: policy.users.keep, named: [...new Set(policy.users.named)].sort((a, b) => a - b), anonymise: policy.users.anonymise },
    files: { hashNames: policy.files.hashNames },
    unreferenced: policy.unreferenced,
    unreferencedRevisions: policy.unreferencedRevisions,
    unpublished: settledSetting(policy.unpublished),
    unpublishedWithNodeAccess: policy.unpublishedWithNodeAccess,
    reading: RULE_TABLES,
    nodeAccess: NODE_ACCESS_PROJECTS,
    defaults: policy.defaults.map(({ types, action, kind, shapes }) => ({ types, action, kind, shapes })),
    defaultFields: fieldRules,
  } : { profile: 'off' }
  return createHash('sha256').update(JSON.stringify(rules)).digest('hex')
}
