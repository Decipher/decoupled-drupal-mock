// Finds the resources in what a site answered, wherever they are, and puts others in their place.
// It does not know which values are replaced: it is given a function for that.
import type { Resource } from 'decoupled-drupal-mock'

type Fields = Record<string, unknown>

const isFields = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value)

/** Whether a value is a resource, and not an identifier, which has a type and an id alone. */
export const isResource = (value: unknown): value is Resource =>
  isFields(value) && typeof value.type === 'string' && typeof value.id === 'string' && ['attributes', 'relationships', 'links'].some((key) => isFields(value[key]))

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

/**
 * A copy of a body with each resource in it changed, at any depth.
 *
 * @param body - A body, or a part of one. It is left as it was.
 * @param change - Gives what takes the place of a resource.
 */
export const mapResources = (body: unknown, change: (resource: Resource) => Resource): unknown => {
  if (Array.isArray(body)) return body.map((item) => mapResources(item, change))
  if (!isFields(body)) return body
  return Object.fromEntries(Object.entries(isResource(body) ? change(body) : body).map(([key, value]) => [key, mapResources(value, change)]))
}
