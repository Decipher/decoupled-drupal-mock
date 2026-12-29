/**
 * The resources a recording leaves out, such as the build's own user, and how a recorded document loses them. It sends no
 * request and writes nothing.
 */

import type { Recorded, Resource } from 'decoupled-drupal-mock'

export interface Exclusion {
  /** Whether the options leave a resource out. */
  exclude: ((resource: Resource) => boolean) | undefined
  /** The ids of what the crawl excluded, so a recorded document listing one by id alone drops it too. */
  ids: Set<string>
}

/** A resource, or a relationship's link to one, as `ids` holds it. */
export const idOf = (resource: { type: string, id: string }): string => `${resource.type}:${resource.id}`

/** Whether a recording leaves a resource out. */
export const excluded = (resource: Resource, { exclude, ids }: Exclusion): boolean => ids.has(idOf(resource)) || !!exclude?.(resource)

/**
 * A recorded JSON:API document without the excluded resources, such as the build's own user in a "who's new" view.
 *
 * @param entry - The recorded answer.
 * @param exclusion - What to leave out of it.
 */
export const scrub = (entry: Recorded, exclusion: Exclusion): Recorded => {
  const body = entry.body as { data?: Resource[] | Resource | null, included?: Resource[], meta?: { count?: number } } | null
  if (!exclusion.exclude || !body || typeof body !== 'object') return entry
  // One resource is read as a list of one. Any other body, such as a menu's linkset, is no JSON:API document.
  const single = !Array.isArray(body.data)
  if (single && !(body.data as Resource | null | undefined)?.type) return entry
  const data = [body.data as Resource[] | Resource].flat()
  // A kept resource names no excluded one in its relationships either.
  const gone = (identifier: { type: string, id: string }): boolean => exclusion.ids.has(idOf(identifier))
  const unlinked = (resource: Resource): Resource => {
    if (!resource.relationships) return resource
    const relationships = Object.fromEntries(Object.entries(resource.relationships).map(([name, relationship]) => {
      const { data } = relationship
      if (Array.isArray(data)) return [name, { ...relationship, data: data.filter((identifier) => !gone(identifier)) }]
      return [name, data && gone(data) ? { ...relationship, data: null } : relationship]
    }))
    return { ...resource, relationships }
  }
  const kept = data.filter((resource) => !excluded(resource, exclusion)).map(unlinked)
  // What a document includes belongs to its one resource, so it goes with it.
  if (single && !kept.length) return { ...entry, body: { ...body, data: null, ...(body.included ? { included: [] } : {}) } }
  const meta = body.meta && typeof body.meta.count === 'number' ? { ...body.meta, count: body.meta.count - (data.length - kept.length) } : body.meta
  return { ...entry, body: { ...body, data: single ? kept[0] : kept, ...(body.included ? { included: body.included.filter((resource) => !excluded(resource, exclusion)).map(unlinked) } : {}), ...(meta ? { meta } : {}) } }
}
