// Finds the resources in what a site answered, wherever they are. It takes out the ones that are dropped and puts others
// in place of the rest. It is given functions that say which are dropped and what takes the place of a resource.
import type { Resource, ResourceIdentifier } from 'decoupled-drupal-mock'

/** A JSON object. */
export type Fields = Record<string, unknown>

export const isFields = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value)

/** A key that an object does not have yet: the one that is asked for, or that with a number after it. */
export const freeKey = (fields: Fields, key: string): string => {
  let free = key
  for (let number = 2; Object.hasOwn(fields, free); number++) free = `${key}.${number}`
  return free
}

/** Whether a value names a resource, or is one. */
export const isIdentifier = (value: unknown): value is ResourceIdentifier => isFields(value) && typeof value.type === 'string' && typeof value.id === 'string'

/** Whether a value is a resource, and not an identifier, which has a type and an id alone. */
export const isResource = (value: unknown): value is Resource => isIdentifier(value) && ['attributes', 'relationships', 'links'].some((key) => isFields((value as unknown as Fields)[key]))

/** Whether a resource looks like configuration. What configuration has and content seldom has is its dependencies. */
export const looksConfig = ({ attributes }: Resource): boolean => Object.hasOwn(attributes ?? {}, 'dependencies')

/**
 * Gives each resource of a body to a function, at any depth: in `data`, in `included` or in a module's own document.
 *
 * @param body - A body, or a part of one.
 * @param take - Is given each resource.
 */
export const eachResource = (body: unknown, take: (resource: Resource) => void): void => {
  if (typeof body !== 'object' || body === null) return
  if (isResource(body)) take(body)
  for (const value of Object.values(body)) eachResource(value, take)
}

/** What is done to the resources of a body. */
export interface Cleaning {
  /** Whether a resource is left out. It is asked of each reference to one too. */
  isDropped: (target: ResourceIdentifier) => boolean
  /** Told of each thing that is taken out. */
  dropped: (what: 'resource' | 'reference') => void
  /** Gives what takes the place of a resource that stays. */
  change: (resource: Resource) => Resource
}

/**
 * A copy of a body with its resources cleaned, at any depth. What is dropped leaves the list it is in, and the count
 * beside that list goes down. Where it stood alone there is null. A relationship to it is emptied in the same way.
 *
 * @param body - A body, or a part of one. It is left as it was.
 * @param cleaning - What is done to its resources.
 */
export const cleanBody = (body: unknown, cleaning: Cleaning): unknown => {
  const gone = (value: unknown): boolean => {
    if (!isIdentifier(value) || !cleaning.isDropped(value)) return false
    cleaning.dropped(isResource(value) ? 'resource' : 'reference')
    return true
  }
  const clean = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.filter((item) => !gone(item)).map(clean)
    if (!isFields(value)) return value
    const copy = Object.fromEntries(Object.entries(isResource(value) ? cleaning.change(value) : value).map(([key, item]) => [key, gone(item) ? null : clean(item)]))
    const { data, meta } = value
    const left = Array.isArray(data) ? data.length - (copy.data as unknown[]).length : 0
    if (left && isFields(meta) && typeof meta.count === 'number') copy.meta = { ...copy.meta as Fields, count: meta.count - left }
    return copy
  }
  return clean(body)
}

/**
 * Whether an answer is about one dropped resource alone, so that nothing of it can stay: the resource's own document, or
 * Decoupled Router's answer for its path.
 *
 * @param body - The body of the answer.
 * @param isDropped - Whether a resource is left out.
 */
export const isAboutDropped = (body: unknown, isDropped: Cleaning['isDropped']): boolean => {
  if (!isFields(body)) return false
  const { data, entity, jsonapi } = body
  if (isResource(data)) return isDropped(data)
  return isFields(entity) && isFields(jsonapi) && isDropped({ type: String(jsonapi.resourceName), id: String(entity.uuid) })
}
