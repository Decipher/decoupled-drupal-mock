// Finds the web links in the content of a finished snapshot that lead to another address than the site's own, and tells
// the ones that work for nobody else from ordinary ones. It gives hosts and counts, and never a whole link or a text.
import type { Resource } from 'decoupled-drupal-mock'
import { isOwnNetwork } from '../own-network.ts'
import { isFields, looksConfig } from './document.ts'
import type { Fields } from './document.ts'

/** How many links lead to each host, which has its port where it is not the usual one. */
export type HostCounts = Map<string, number>

/** The links in the content of a snapshot, by what their host says of them. */
export interface Links {
  /** To a loopback or private address, or a name that only a developer's network knows. */
  local: HostCounts
  /** To the path of a public file of this snapshot, on another public host. That is most likely an earlier address of the site. */
  moved: HostCounts
  /** To any other host. */
  outside: HostCounts
}

/** A link as it stands in a text: its scheme and host, then its path. A name and a password before the host are left out. */
const LINK = /\b(https?:\/\/)(?:[^\s"'<>\\/?#@]*@)?(\[[\da-f:.]+\]|[^\s"'<>\\/?#@:,;&()[\]]+)(:\d+)?(\/[^\s"'<>\\?#]*)?/gi

/** The properties of a field that Drupal makes from another one. A link in both is one link that somebody wrote. */
const MADE_FROM: Record<string, string> = { processed: 'value', resolvable_uri: 'uri' }

/** The addresses in a consumer are settings of a frontend, as those in configuration are of the site. */
const isSetting = (resource: Resource): boolean => resource.type.startsWith('consumer--') || looksConfig(resource)

const add = (counts: HostCounts, host: string, count: number): void => { counts.set(host, (counts.get(host) ?? 0) + count) }

/** How often each link is in a value, by the link without its query. */
const linksIn = (value: unknown): Map<string, number> => {
  const found = new Map<string, number>()
  if (typeof value === 'string') {
    if (value.includes('://')) for (const [, scheme, host, port = '', path = ''] of value.matchAll(LINK)) add(found, `${scheme!.toLowerCase()}${host!.replace(/\.+$/, '')}${port}${path}`, 1)
  } else if (Array.isArray(value)) {
    for (const item of value) for (const [link, count] of linksIn(item)) add(found, link, count)
  } else if (isFields(value)) for (const [link, count] of linksInFields(value)) add(found, link, count)
  return found
}

/** The same for an object. A link counts as often as the property has it that has it most, of one and what is made from it. */
const linksInFields = (fields: Fields): Map<string, number> => {
  const found = new Map<string, number>()
  for (const [key, value] of Object.entries(fields)) {
    const source = MADE_FROM[key]
    const known = source === undefined || !Object.hasOwn(fields, source) ? undefined : linksIn(fields[source])
    for (const [link, count] of linksIn(value)) add(found, link, Math.max(0, count - (known?.get(link) ?? 0)))
  }
  return found
}

/** Collects the links of a snapshot, a file of resources at a time. */
export interface LinkFinder {
  /** Takes the resources of one type in one language. */
  take: (resources: Resource[]) => void
  /** Gives what was found, once every file was taken. */
  found: () => Links
}

/**
 * Makes what collects the links in the content of a snapshot. Configuration is left out, as an address there is a setting.
 *
 * @param origin - The address the snapshot has in place of the site's.
 */
export const createLinkFinder = (origin: string | undefined): LinkFinder => {
  const isOwn = (link: string): boolean => !!origin && (link === origin || link.startsWith(`${origin}/`))
  // A list in another language has what is not translated too, which is the same copy.
  const seen = new Set<string>()
  const files = new Set<string>()
  const links = new Map<string, number>()
  return {
    take: (resources) => {
      for (const resource of resources) {
        const { type, id } = resource
        const attributes = Object(resource.attributes) as Fields
        const copy = `${type} ${id} ${String(attributes.langcode)}`
        if (seen.has(copy) || isSetting(resource)) continue
        seen.add(copy)
        if (type === 'file--file' && isFields(attributes.uri)) files.add(String(attributes.uri.url))
        for (const [link, count] of linksIn(attributes)) if (!isOwn(link)) add(links, link, count)
      }
    },
    found: () => {
      const all: Links = { local: new Map(), moved: new Map(), outside: new Map() }
      for (const [link, count] of links) {
        if (!URL.canParse(link)) continue
        const { host, pathname } = new URL(link)
        add(isOwnNetwork(link) ? all.local : files.has(pathname) ? all.moved : all.outside, host, count)
      }
      return all
    },
  }
}

/** The most hosts that are named of one kind. */
const MOST_HOSTS = 10

const totalOf = (counts: HostCounts): number => [...counts.values()].reduce((sum, count) => sum + count, 0)

/** The hosts with their counts, the most frequent first. */
const hostLines = (counts: HostCounts): string[] => {
  const hosts = [...counts].sort(([a, most], [b, count]) => count - most || (a < b ? -1 : 1))
  const more = hosts.length - MOST_HOSTS
  return [...hosts.slice(0, MOST_HOSTS).map(([host, count]) => `  ${host}: ${count}`), ...(more > 0 ? [`  and ${more} more`] : [])]
}

/**
 * What `check` prints of the links. An outside host is not named, as a link to another website is ordinary content.
 *
 * @param links - What was found.
 */
export const linkLines = ({ local, moved, outside }: Links): string[] => [
  ...(local.size ? [`Links in content to a local or private address, which nobody else can open: ${totalOf(local)}`, ...hostLines(local)] : []),
  ...(moved.size ? [`Links in content to files of this site at another address, which may be an earlier one: ${totalOf(moved)}`, ...hostLines(moved)] : []),
  ...(local.size || moved.size ? ['Correct these links on the site and record it again. They do not count for `--strict`.'] : []),
  ...(outside.size ? [`Links in content to other websites: ${totalOf(outside)}, to ${outside.size} host${outside.size === 1 ? '' : 's'}`] : []),
]
