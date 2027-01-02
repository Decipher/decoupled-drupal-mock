/**
 * A small Drupal with a made-up personal value in every place a recording can hold one. No value is a real person's.
 *
 * Each value that the defaults have to take out has the word `planted` in it. A place that mentions somebody mentions an
 * account of its own, after a word that names the place. So a test can tell that the place was recorded and what became
 * of the mention. A path that no part of the site knows is answered with a mention too. A new kind of recorded route
 * then holds one without a change here.
 */

import { omitted, resource, row } from './sanitize-site'
import type { Row, Site } from './sanitize-site'
import type { Answer } from './serve'

/** The places that mention an account, in a text of the site's own. */
export const PLACES = [
  'title', 'body', 'link', 'alt', 'menu', 'linkset', 'settings', 'view', 'router', 'canvas', 'route', 'request', 'refusal', 'header', 'included', 'module', 'spanish', 'elsewhere',
] as const
export type Place = typeof PLACES[number]

const uidOf = (place: Place): number => 100 + PLACES.indexOf(place)

/** What a place says of its account, on the site and in a snapshot. */
export const mention = (place: Place): string => `at-${place} Planted ${place}, planted.${place}@site.test`
export const replaced = (place: Place): string => `at-${place} user-${uidOf(place)}, user-${uidOf(place)}@example.com`

/** The values that a rule replaces, by where they are. */
export const REPLACED = {
  'the name of an account': 'Planted Author',
  'the displayed name of an account': 'Planted D. Author',
  'the address of an account': 'planted.author@site.test',
  'the first address of an account': 'planted.init@site.test',
  'a text field of an account': 'planted biography',
  'a telephone field of an account': 'planted 0100',
  'a field of an account that another module adds': 'planted hobby',
  'the path of an account': '/people/planted-author',
  'a link of an account': 'https://planted.test/author',
  'the metatag of an account': 'planted metatag',
  'a text with JSON in it, of an account': 'planted preferences',
  'the name on a comment': 'Planted Commenter',
  'the address on a comment': 'planted.commenter@site.test',
  'the home page on a comment': 'https://planted.test/home',
  'the host of a comment': 'planted.host.test',
  'a field with an address': 'planted.contact@site.test',
  'a field stored as a telephone number': 'planted 0200',
  'a field stored as an address': 'planted.stored@site.test',
  'a street': '1 Planted Street',
  'the note of a revision': 'planted revision note',
  'a token in configuration': 'planted-view-token',
  'an address in configuration': 'planted.view@site.test',
  'a secret in configuration that only a route has': 'planted-route-secret',
  'an address of a resource that only a route has': 'planted.gift@site.test',
} as const

/** The values that go with what is left out. */
export const LEFT_OUT = {
  'a page of the theme': 'planted theme markup',
  'a requested page of the theme': 'planted theme of a request',
  'a type that visitors do not read': 'planted ledger entry',
  'the router answer for a hidden page': 'planted router answer',
  'a page that is published and hidden': 'planted hidden page',
  'a contact message': 'planted contact message',
  'sent mail': 'planted sent mail',
  'an account that nothing refers to': 'Planted Stranger',
  'the picture of an account': 'planted picture bytes',
  'the URL of a request': 'Planted%20Author',
  'the name of a public file': 'planted-author.jpg',
  'the name of a file that the site does not describe': 'planted-stranger.pdf',
  'the id of a draft that Drupal only names': 'planted-draft-id',
} as const

/** What the defaults keep, as no rule can know it or as it is somewhere the sweep does not change. */
export const KEPT = {
  'an address in a text, of nobody with an account': 'kept.desk@site.test',
  'a number in a text': '+44 20 7946 0958',
  'a first name in a field of its own': 'Kimberly',
  'a name in configuration': 'Friends of Kim Remains',
  'a name in the folder of a file': 'kim-remains/',
  'a name in a longer word': 'preKim Remains',
  'a name that is too short to look for': 'told by Kit',
  'a choice from a list, of an account': 'oat-milk',
} as const

/** The texts of parts that no page shows. The defaults keep them, and the settings in `WITHOUT_PARTS` leave them out. */
export const PARTS = {
  'a part that nothing refers to': 'a remark that was taken off its page',
  'a part of that part': 'a footnote to the remark',
  'a part at a later revision': 'a remark for next season',
} as const
export const WITHOUT_PARTS = { unreferenced: 'drop', unreferencedRevisions: 'drop' }

/** The field that a rule of the config can keep, and its value. The defaults replace it. */
export const BY_RULE = { field: 'node--page.field_office_email', value: 'kept.office@site.test' }

const text = (value: string) => ({ value, format: 'plain', processed: `<p>${value}</p>` })
const account = (id: string, uid: number, attributes: Record<string, unknown>, relationships: Record<string, unknown> = {}): Row => {
  const fields = { drupal_internal__uid: uid, display_name: attributes.name, preferred_langcode: 'en', ...attributes }
  return { resource: resource('user--user', id, fields, relationships), visitor: resource('user--user', id, { display_name: fields.display_name }) }
}
const to = (type: string, id: string, target?: number | string) => ({ type, id, ...(target === undefined ? {} : { meta: { drupal_internal__target_id: target } }) })
const hidden = (given: Row): Row => ({ ...given, visitor: 'none' })
const stored = (name: string, type: string, entity = 'node'): Row => row('field_storage_config--field_storage_config', name, { entity_type: entity, field_name: name, field_storage_config_type: type, dependencies: {} })
const file = (id: string, name: string): Row => row('file--file', id, { filename: name, uri: { value: `public://${name}`, url: `/sites/default/files/${name}` } })
const html = (body: string): Answer => ({ status: 404, headers: { 'content-type': 'text/html' }, body: `<!DOCTYPE html><html><body>${body}</body></html>` })

const author = account('author', 7, {
  name: REPLACED['the name of an account'], display_name: REPLACED['the displayed name of an account'], mail: REPLACED['the address of an account'], init: REPLACED['the first address of an account'],
  field_about: text(REPLACED['a text field of an account']), field_phone: REPLACED['a telephone field of an account'], field_hobby: [REPLACED['a field of an account that another module adds']],
  field_site: { uri: REPLACED['a link of an account'], title: 'Site' }, field_diet: KEPT['a choice from a list, of an account'], field_settings: JSON.stringify({ note: REPLACED['a text with JSON in it, of an account'] }),
  metatag: [{ tag: 'meta', attributes: { name: 'title', content: REPLACED['the metatag of an account'] } }, { tag: 'link', attributes: { rel: 'canonical', href: REPLACED['a link of an account'] } }],
  path: { alias: REPLACED['the path of an account'], pid: 1, langcode: 'en' },
}, { user_picture: { data: to('file--file', 'picture') } })
const mentioned = PLACES.map((place) => account(place, uidOf(place), { name: `Planted ${place}`, mail: `planted.${place}@site.test` }))
const people = [to('user--user', 'kim', 90), to('user--user', 'kit', 91), ...PLACES.map((place) => to('user--user', place, uidOf(place)))]

const partAt = (id: string, revision: number) => ({ type: 'paragraph--remark', id, meta: { drupal_internal__target_id: 1, target_revision_id: revision } })
const part = (id: string, revision: number, note: string, ...parts: unknown[]): Row => row('paragraph--remark', id, { drupal_internal__revision_id: revision, parent_id: '1', parent_type: 'node', status: true, field_note: note }, { field_parts: { data: parts } })
const remarks = [
  part('shown', 1, 'A remark'), part('edited', 3, PARTS['a part at a later revision']),
  part('removed', 4, PARTS['a part that nothing refers to'], partAt('footnote', 5)), part('footnote', 5, PARTS['a part of that part']),
]

/** A picture named for a person, in each way that a text has a link to it. */
const PORTRAIT = `2026-10/${LEFT_OUT['the name of a public file']}`
const pictures = `<a href="/sites/default/files/${PORTRAIT}"><img src="/sites/default/files/styles/large/public/${PORTRAIT}?itok=a1B2c3D4"></a> <a href="/sites/default/files/${LEFT_OUT['the name of a file that the site does not describe']}">Read</a>`

const page = row('node--page', 'a', {
  drupal_internal__nid: 1, title: mention('title'), status: true, body: text(mention('body')), field_link: { uri: `mailto:planted.link@site.test`, title: mention('link') },
  field_contact_email: REPLACED['a field with an address'], field_line: REPLACED['a field stored as a telephone number'], field_desk: REPLACED['a field stored as an address'],
  field_place: { address_line1: REPLACED['a street'], country_code: 'GB' }, revision_log: REPLACED['the note of a revision'],
  field_notes: `Ask ${KEPT['an address in a text, of nobody with an account']} or ${KEPT['a number in a text']}, ${KEPT['a name that is too short to look for']}`,
  field_pictures: text(pictures), field_first_name: KEPT['a first name in a field of its own'], field_joined: KEPT['a name in a longer word'], field_office_email: BY_RULE.value,
}, { uid: { data: to('user--user', 'author', 7) }, field_people: { data: people }, field_parts: { data: [partAt('shown', 1), partAt('edited', 2)] }, field_image: { data: { ...to('file--file', 'image', 3), meta: { alt: mention('alt') } } } })
const inSpanish = (given: Row): Row => ({ resource: { ...given.resource, attributes: { ...given.resource.attributes, title: mention('spanish') } }, onlyIn: 'es' })

const comment = row('comment--comment', 'c', {
  drupal_internal__cid: 5, entity_type: 'node', field_name: 'comment', thread: '01/', name: REPLACED['the name on a comment'], mail: REPLACED['the address on a comment'],
  homepage: REPLACED['the home page on a comment'], hostname: REPLACED['the host of a comment'],
})
const view = row('view--view', 'v', { drupal_internal__id: 'v', status: true, dependencies: {}, display: { default: { display_options: { api_token: REPLACED['a token in configuration'], to: REPLACED['an address in configuration'] } } } })

/** Where the draft would be that Drupal names in what it omits, and gives to nobody. */
const DRAFT = `/jsonapi/node/page/${LEFT_OUT['the id of a draft that Drupal only names']}`

/** The site. */
export const planted: Site = {
  types: {
    'node--page': [
      { ...page, onlyIn: 'en' }, inSpanish(page),
      hidden(row('node--page', 'hidden', { drupal_internal__nid: 2, status: true, title: LEFT_OUT['a page that is published and hidden'] })),
      hidden(row('node--page', 'draft', { drupal_internal__nid: 3, status: false, title: 'A draft' })),
    ],
    'comment--comment': [comment],
    'paragraph--remark': remarks,
    'user--user': [author, ...mentioned, account('kim', 90, { name: 'Kim Remains' }), account('kit', 91, { name: 'Kit' }), account('stranger', 8, { name: LEFT_OUT['an account that nothing refers to'] })],
    'field_storage_config--field_storage_config': [stored('field_line', 'telephone'), stored('field_desk', 'email'), stored('field_place', 'address'), stored('field_diet', 'list_string', 'user')],
    'view--view': [view],
    'menu--menu': [row('menu--menu', 'm', { drupal_internal__id: 'main', dependencies: {} })],
    'user_role--user_role': [row('user_role--user_role', 'r', { drupal_internal__id: 'friends', label: KEPT['a name in configuration'], dependencies: {} })],
    'file--file': [file('image', `${KEPT['a name in the folder of a file']}image.png`), file('picture', 'picture.png'), file('portrait', PORTRAIT)],
    'acme_ledger--entry': [hidden(row('acme_ledger--entry', '1', { note: LEFT_OUT['a type that visitors do not read'] }))],
    'contact_message--feedback': [row('contact_message--feedback', '1', { message: LEFT_OUT['a contact message'] })],
    'easy_email--default': [row('easy_email--default', '1', { body_html: LEFT_OUT['sent mail'] })],
  },
  omits: { 'node--page': [LEFT_OUT['the id of a draft that Drupal only names']] },
  config: ['view--view', 'menu--menu', 'user_role--user_role', 'field_storage_config--field_storage_config'],
  more: {
    [`/sites/default/files/${PORTRAIT}`]: { headers: { 'content-type': 'image/jpeg' }, body: 'portrait' },
    '/sites/default/files/kim-remains/image.png': { headers: { 'content-type': 'image/png' }, body: 'image' },
    '/sites/default/files/picture.png': { headers: { 'content-type': 'image/png' }, body: LEFT_OUT['the picture of an account'] },
    '/jsonapi/node/page/draft': { status: 403, body: { errors: [{ status: '403', detail: `The current user is not allowed to GET the selected resource. ${mention('refusal')}` }] } },
    '/router/translate-path?path=%2Fnode%2F1': { body: { label: mention('router'), entity: { type: 'node', uuid: 'a' }, jsonapi: { resourceName: 'node--page' } } },
    '/router/translate-path?path=%2Fnode%2F2': { body: { label: LEFT_OUT['the router answer for a hidden page'], entity: { type: 'node', uuid: 'hidden' }, jsonapi: { resourceName: 'node--page' } } },
    '/jsonapi/menu_items/main': { body: { data: [{ type: 'menu_link_content--menu_link_content', id: 'l', attributes: { title: mention('menu') } }] } },
    '/system/menu/main/linkset': { body: { linkset: [{ item: [{ href: '/people/planted-author', title: mention('linkset') }] }] } },
    '/jsonapi/decoupled/settings': { body: { data: { slogan: mention('settings') } } },
    '/jsonapi/views/v/default': { body: { data: [page.resource, author.visitor, comment.resource], included: [author.resource], meta: { title: mention('view') } } },
    '/canvas/content-api?requestUri=/': { body: {} },
    '/canvas/content-api?requestUri=%2Fnode%2F1': { body: { content: { element: 'js-text', props: { text: mention('canvas') } } } },
    // A module's own document, with resources some way down.
    '/shop': { body: { meta: omitted(DRAFT), note: mention('route'), carts: [{ item: resource('order_item--gift', 'g', { field_gift_email: REPLACED['an address of a resource that only a route has'], label: mention('module') }) }, { with: resource('acme--service', 's', { dependencies: {}, client_secret: REPLACED['a secret in configuration that only a route has'] }) }] } },
    '/remarks': { body: { data: remarks.map(({ resource: given }) => given) } },
    '/moved': { status: 302, headers: { location: `https://elsewhere.test/?to=${encodeURIComponent(mention('header'))}` }, body: '' },
    '/gone': html(LEFT_OUT['a page of the theme']),
    '/lost': html(LEFT_OUT['a requested page of the theme']),
    '/jsonapi/node/page?page[limit]=1': { body: { data: [page.resource], meta: omitted(DRAFT) } },
    '/jsonapi/node/page/a?include=uid,field_people': { body: { data: page.resource, included: [author.visitor, comment.resource, row('node--page', 'b', { title: mention('included') }).resource], meta: { note: mention('request') } } },
  },
  rest: { body: { label: mention('elsewhere') } },
}

/** The paths a config names, and the lines of its requests file. */
export const routes = ['/remarks', '/shop', '/moved', '/gone', '/a-route-that-the-site-does-not-list']
export const requests = ['/jsonapi/paragraph/remark/removed', '/jsonapi/node/page?page[limit]=1', '/jsonapi/node/page/a?include=uid,field_people', '/lost', `/jsonapi/node/page?filter[title]=${LEFT_OUT['the URL of a request']}`, '/jsonapi/user/user?sort=name']
