/** A JSON:API resource identifier. */
export interface ResourceIdentifier { type: string, id: string, meta?: Record<string, unknown> }

/** A resource as Drupal serialises it in an individual response. */
export interface Resource {
  type: string
  id: string
  links?: Record<string, { href: string }>
  attributes?: Record<string, unknown>
  relationships?: Record<string, { data: ResourceIdentifier | ResourceIdentifier[] | null, links?: Record<string, { href: string }> }>
  meta?: Record<string, unknown>
}

/** A JSON:API document. */
export interface Document {
  jsonapi?: { version: string, meta?: Record<string, unknown> }
  data?: Resource | Resource[] | ResourceIdentifier | ResourceIdentifier[] | null
  included?: Resource[]
  links?: Record<string, { href: string } | null>
  meta?: Record<string, unknown>
  errors?: Array<{ title: string, status: string, detail?: string, links?: Record<string, { href: string }>, source?: Record<string, string> }>
}

/** A response recorded from Drupal for a route the engine does not compute. */
export interface Recorded { status: number, headers: Record<string, string>, body: unknown }

/** What a recording of a site says of itself, as far as the engine reads it: the recorder writes more. */
export interface Snapshot {
  /** Whether personal data was taken out or replaced, and by which profile. Without it, the snapshot counts as unsanitized. */
  sanitize?: { sanitized?: boolean, profile?: string }
}

/** The manifest of a preset build. */
export interface Manifest {
  preset: string
  /** The dump's layout, which an engine checks it can read. A manifest without one is format 1. */
  format?: number
  /** What the build recorded: Drupal's version, every contributed module's, and any patch that no release of a module holds. */
  drupal: {
    core: string
    profile: string
    modules: Record<string, string>
    patches?: Record<string, string[]>
    /** Whether the site turned on JSON:API's `jsonapi.debug`, so its recorded answers name what they omit. */
    jsonapiDebug?: true
  }
  built: string
  /** How a snapshot of a site was recorded. A preset, which holds a demo's content, has none. */
  snapshot?: Snapshot
  /** The origin every absolute URL in the dump was rewritten to. */
  origin: string
  /** The languages the dump holds, as `langcode` to URL prefix (`''` for the default language). */
  languages: Record<string, string>
  /** The default langcode. */
  defaultLanguage: string
  /**
   * How the site detects a request's language, from its `language.types` configuration: the methods it detects the
   * interface language by, in order, such as `language-user` and `language-url`. A dump built before it has none, and
   * is answered in the language of the URL's prefix. `selected` is the language `language-selected` gives, when the
   * site sets one rather than its default language.
   */
  negotiation?: { interface: string[], selected?: string }
  files: Record<string, string>
  /** The hash of each recording of the oracle, kept beside the dump and not in it. */
  oracle?: Record<string, string>
  /**
   * The cache headers the site sends: `public` with an answer its page cache may keep, `private` with one it never
   * keeps. Each holds `cache-control`, `vary` and `expires` as the site sent them. A dump built before them has none.
   */
  cache?: { public: Record<string, string>, private: Record<string, string> }
}

/** A preset build, in memory. */
export interface Dump {
  manifest: Manifest
  /** The JSON:API index per langcode, as Drupal serves it. */
  index: Record<string, Document>
  /** Every resource per langcode, by resource type, as its individual response's `data`. */
  resources: Record<string, Record<string, Resource[]>>
  /** Recorded routes keyed by `METHOD path?sorted=query`. */
  recorded: Record<string, Recorded>
  /** The accounts and consumers the mock signs in, from the build's configuration. */
  identities?: { accounts: Array<{ name: string, password?: string, roles?: string[] }>, consumers: Array<{ clientId: string, secret?: string, confidential?: boolean, grants: Array<'client_credentials' | 'password' | 'authorization_code' | 'refresh_token'>, scopes?: Record<string, string>, user?: string, pkce?: boolean, redirectUris?: string[] }>, passwordGrant?: boolean }
  /** What Drupal answered the build's filter probes, per resource type: a dump built before them has none. */
  filters?: Record<string, TypeFilters>
  /** What Drupal answered a filter or sort by a field a reader does not see, by type, reader and field: only a recording that asked has it. */
  hiddenFields?: HiddenFields
  /** What the anonymous user may read, per langcode and type. A type not named is readable in full. */
  access?: Record<string, Record<string, Access>>
  /**
   * What each account the build signed in may read, by the user's id, in the shape of `access`. Its own answers to
   * recorded routes are in `recorded`, under the route's key with `#<user id>` after it. An account not here, and every
   * account of a dump built before them, reads everything.
   */
  accounts?: Record<string, Record<string, Record<string, Access>>>
  /** An extension's fixtures as `type:id`, per langcode, which no recording of an account knows of. A preset has none. */
  fixtures?: Record<string, string[]>
}

/** What one reader, a visitor or an account, may read of a resource type. */
export interface Access {
  /** The ids it may read. A type without them is readable in full. */
  visible?: string[]
  /** The fields it reads on no resource. */
  hidden?: string[]
  /** The fields it doesn't read of one resource and reads of another, by the resource's id. */
  withheld?: Record<string, string[]>
  /** It may not list the type at all. */
  forbidden?: true
  /** Resources Drupal reports as omitted to every user, so no view holds their data: they take a place in a collection and are reported, never served. */
  phantom?: string[]
  /**
   * Resources Drupal reads into this reader's page and then leaves out, so they hold their place in it. A list of
   * configuration leaves out the rest before it pages. Learned only from a site that names its omissions.
   */
  omitted?: string[]
  /**
   * How many places of the type's list hold nothing the build could read, by the id of the resource they come after, or
   * `''` for the start of the list. Learned by paging a site that doesn't name its omissions, and never of configuration.
   */
  gaps?: Record<string, number>
  /** The same for the list sorted by number, rising. A list sorted the other way is this one read backwards. */
  gapsById?: Record<string, number>
  /**
   * A type no module lets this reader filter, so JSON:API answers any filtered collection of it with nothing. A content
   * entity type is filterable only where a module implements `hook_jsonapi_ENTITY_TYPE_filter_access()`.
   */
  unfilterable?: true
  /** What Drupal says when it refuses a resource by its id, with the ids it says it of, or none for every one it refuses. */
  refusals?: Record<string, string[]>
  /** The fields an account may not filter or sort by, of the ones a visitor may not. */
  unsortable?: string[]
}

/** What Drupal answered a filter or a sort by one field. */
export interface HiddenOutcome {
  /**
   * `refused` is a 403 and `failed` a 500, with Drupal's words in `detail`, and `missing` its 400 for a field that does
   * not exist. `empty` and `allowed` are lists, without and with resources, of every one that has a value.
   */
  state: 'refused' | 'missing' | 'failed' | 'empty' | 'allowed'
  detail?: string
}

/** What Drupal answered by a field a reader does not see, or by what a path to it must end with. */
export type HiddenField = (HiddenOutcome & { sort?: HiddenOutcome }) | { state: 'incomplete', specifiers: string[], below?: HiddenOutcome & { path: string, sort?: HiddenOutcome } }

/** The fields each reader does not see, by resource type, reader and field, as `filters.json.gz` holds them beside the types. */
export type HiddenFields = Record<string, { visitor?: Record<string, HiddenField>, administrator?: Record<string, HiddenField> }>

/** What the build learned of a type's filter paths by asking Drupal, as `filters.json.gz` holds it. */
export interface TypeFilters {
  /** A configuration entity type: Drupal checks only that a path's first field exists. */
  config?: true
  /** The fields a visitor may not filter or sort by. */
  refused?: string[]
  /** The fields Drupal says do not exist, although resources carry them. */
  missing?: string[]
  /** Each field a path may not end at, with what it must end with instead, in Drupal's order. */
  specifiers?: Record<string, string[]>
  /** Drupal's 500 for a field, or a field and one of its specifiers, keyed `field` or `field.specifier`. */
  failures?: Record<string, string>
}
