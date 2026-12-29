import { afterEach, describe, expect, it } from 'vitest'
import { FIXED_PAGE, withoutTheme } from '../src/sanitize/themed'
import { closeServers } from './serve'
import { recordSiteOf, row } from './sanitize-site'

afterEach(closeServers)

const pageOf = (body: unknown, type?: string) => {
  let count = 0
  const headers = type ? { 'content-type': type } : {}
  return { ...withoutTheme({ status: 404, headers, body }, () => { count++ }), count, headers }
}

describe('an answer that is a page', () => {
  it.each([['<p>x</p>', 'text/html; charset=UTF-8'], ['<html/>', 'application/xhtml+xml'], ['\n<!doctype HTML><html>', undefined], ['<html lang="en">', 'text/plain']])('loses its body: %s of %s', (body, type) => {
    expect(pageOf(body, type)).toMatchObject({ status: 404, body: FIXED_PAGE, count: 1 })
  })

  it.each([['', 'text/html'], ['csrf', 'text/plain'], [{ html: '<html>' }, 'application/json'], ['<html5>', undefined]])('is not %j of %s', (body, type) => {
    expect(pageOf(body, type)).toMatchObject({ body, count: 0 })
  })
})

describe('a recording with themed pages', () => {
  it('has their status and content type, in the routes and in the requests', async () => {
    const theme = { status: 404, headers: { 'content-type': 'text/html' }, body: '<!DOCTYPE html><html><body>planted markup</body></html>' }
    const { recorded, reads, everything, out } = await recordSiteOf({ types: { 'node--page': [row('node--page', 'a')] }, more: { '/gone': theme, '/lost': theme } }, { routes: ['/gone'] }, { requests: ['/lost'] })
    expect(recorded()['GET /gone']).toMatchObject({ status: 404, headers: { 'content-type': 'text/html' }, body: FIXED_PAGE })
    expect(reads()).toMatchObject([{ request: '/lost', status: 404, headers: { 'content-type': 'text/html' }, body: FIXED_PAGE }])
    expect(everything()).not.toContain('planted')
    expect(out).toContain('HTML pages of the site replaced by a fixed one: 2')
  })
})
