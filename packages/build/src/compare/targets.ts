// Whether a relationship leads to the same things in two snapshots. It is given values and returns what it found.
import { same } from './sides.ts'

/** What a relationship leads to, as JSON:API gives it. */
interface Target { type?: string, id?: string, meta?: Record<string, unknown> }

/** A relationship, as far as it is compared. Its links have the UUID and the revision of the resource that it is on. */
interface Relationship { data?: Target | Target[] | null, meta?: unknown }

/** Whether an internal id is on several targets of a type in one snapshot, so that it names none of them. */
export type IsShared = (type: string, id: unknown) => boolean

/** What a reference says beside what it leads to, such as the alternative text of an image. A revision has another number in each install. */
const besidesOf = ({ id: _id, meta: { drupal_internal__target_id: _internal, target_revision_id: _revision, ...meta } = {}, ...rest }: Target): object => ({ ...rest, meta })

/** Whether two references lead to one thing. They do by its internal id or machine name, or else by its UUID. */
const sameTarget = (a: Target, b: Target, isShared: IsShared): boolean => {
  const [from, to] = [a, b].map(({ meta }) => meta?.drupal_internal__target_id)
  const isNamed = from !== undefined && from !== null && String(from) === String(to) && !isShared(String(a.type), from)
  return (a.id === b.id || isNamed) && same(besidesOf(a), besidesOf(b))
}

/** Whether a relationship is the same in both. The order of its items counts. */
export const sameRelationship = (a: unknown, b: unknown, isShared: IsShared): boolean => {
  const [from, to] = [a, b] as [Relationship | undefined, Relationship | undefined]
  if (!from || !to || !from.data || !to.data || Array.isArray(from.data) !== Array.isArray(to.data)) return same(from?.data, to?.data) && !from === !to
  const [was, is] = [[from.data].flat(), [to.data].flat()]
  return was.length === is.length && was.every((target, at) => sameTarget(target, is[at]!, isShared)) && same(from.meta, to.meta)
}
