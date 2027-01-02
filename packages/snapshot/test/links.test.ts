/** The links that `check` counts in the content of a snapshot, by the host they lead to. */

import { describe, expect, it } from 'vitest'
import { createLinkFinder, linkLines } from '../src/sanitize/links'
import { resource } from './sanitize-site'

const OLD = 'http://127.0.0.1:8123'
const ADVICE = 'Correct these links on the site and record it again. They do not count for `--strict`.'

/** What is found in some lists of resources, each as a file has them. */
const found = (...files: Array<Array<ReturnType<typeof resource>>>) => {
  const finder = createLinkFinder('https://drupal.invalid')
  for (const file of files) finder.take(file)
  const { local, moved, outside } = finder.found()
  return { local: Object.fromEntries(local), moved: Object.fromEntries(moved), outside: Object.fromEntries(outside) }
}
/** The same for one page with a text. */
const inText = (text: unknown) => found([resource('node--page', 'a', { text })])

describe('the links in the content of a snapshot', () => {
  // Each has a `*` where the host is, as `yarn lint:private` refuses an address that has one of these.
  it.each([
    ['<a href="http://*/a">a</a>', '127.0.0.1:8123'], ['(http://*)', 'localhost:8080'], ['https://*/a, and', '10.1.2.3'], ['http://*?a=b', '192.168.1.20:8443'],
    ['http://*/a', '[::1]:8888'], ['https://*/a', 'shop.ddev.site'], ['http://*/node/1', 'drupal'], ['http://*/a', 'site.test'],
  ])('has %s as one that works for nobody else, with %s as its host', (text, host) => { expect(inText(text.replaceAll('*', host))).toEqual({ local: { [host]: 1 }, moved: {}, outside: {} }) })

  it('gives a host in one form', () => { expect(inText('http://localhost. HTTP://LOCALHOST:80/a http://localhost').local).toEqual({ localhost: 3 }) })

  it('has one to a public host as an outside one', () => {
    expect(inText(['https://www.example.org/a', 'https://127.0.0.1.example.org', 'https://planted:hush@www.example.org/b'])).toEqual({ local: {}, moved: {}, outside: { 'www.example.org': 2, '127.0.0.1.example.org': 1 } })
  })

  it.each(['https://drupal.invalid/a', 'https://drupal.invalid', '/node/1', 'mailto:sam@localhost', 'localhost:8080', '//localhost/a', 'http://', 'http://[::x]/a', 'http://site.test:99999/', 5, null])('has nothing in %s', (text) => {
    expect(inText(text)).toEqual({ local: {}, moved: {}, outside: {} })
  })

  it('counts a link once that is in a text and in what Drupal makes of it, and one that only the latter has', () => {
    const link = `<a href="${OLD}/a">a</a>`
    expect(inText({ value: link, format: 'html', processed: `<p>${link}</p>` }).local).toEqual({ '127.0.0.1:8123': 1 })
    expect(inText([{ value: link + link, processed: link + link }, { value: link, processed: link }]).local).toEqual({ '127.0.0.1:8123': 3 })
    expect(inText({ value: link, processed: `${link}<img src="${OLD}/b.png">` }).local).toEqual({ '127.0.0.1:8123': 2 })
    expect(inText({ uri: OLD, title: 'a', resolvable_uri: OLD }).local).toEqual({ '127.0.0.1:8123': 1 })
    expect(inText({ processed: link }).local).toEqual({ '127.0.0.1:8123': 1 })
  })

  it('counts a text once that is in the list of another language because it is not translated', () => {
    const page = (langcode: string) => resource('node--page', 'a', { langcode, text: OLD })
    expect(found([page('en')], [page('en')]).local).toEqual({ '127.0.0.1:8123': 1 })
    expect(found([page('en')], [page('es')]).local).toEqual({ '127.0.0.1:8123': 2 })
  })

  it('has none of a setting, in configuration or of a consumer', () => {
    expect(found([resource('search_server--search_server', 's', { dependencies: {}, url: 'http://localhost:8983' })], [resource('consumer--consumer', 'c', { redirect: ['http://localhost:3000'] })]).local).toEqual({})
  })

  it('takes a public host that has a file of the snapshot for an earlier address of the site', () => {
    const file = resource('file--file', 'f', { uri: { value: 'public://2026-01/a b.png', url: '/sites/default/files/2026-01/a%20b.png' } })
    const page = resource('node--page', 'a', { text: '<img src="https://old.example.org/sites/default/files/2026-01/a%20b.png?itok=x"> https://www.example.org/sites/default/files/2026-01/c.png' })
    for (const files of [[[file], [page]], [[page], [file]]]) expect(found(...files)).toEqual({ local: {}, moved: { 'old.example.org': 1 }, outside: { 'www.example.org': 1 } })
  })

  it('takes a resource with no attributes', () => { expect(found([{ type: 'node--page', id: 'a' } as ReturnType<typeof resource>]).local).toEqual({}) })
})

describe('the lines of the links', () => {
  it('name each host with its count, the most frequent first and ten at most', () => {
    const local = new Map(Array.from({ length: 12 }, (_, index) => [`site-${String(index).padStart(2, '0')}.test`, index === 11 ? 5 : 1]))
    expect(linkLines({ local, moved: new Map([['old.example.org', 2]]), outside: new Map([['a.example.org', 3], ['b.example.org', 1]]) })).toEqual([
      'Links in content to a local or private address, which nobody else can open: 16', '  site-11.test: 5', ...Array.from({ length: 9 }, (_, index) => `  site-0${index}.test: 1`), '  and 2 more',
      'Links in content to files of this site at another address, which may be an earlier one: 2', '  old.example.org: 2', ADVICE,
      'Links in content to other websites: 4, to 2 hosts',
    ])
  })

  it('say no more than a count of outside links, and nothing where there is none', () => {
    expect(linkLines({ local: new Map(), moved: new Map(), outside: new Map([['a.example.org', 3]]) })).toEqual(['Links in content to other websites: 3, to 1 host'])
    expect(linkLines({ local: new Map(), moved: new Map(), outside: new Map() })).toEqual([])
  })
})
