import { expect, it } from 'vitest'
import { figuresOf } from './scale/figures.mjs'

it('reads the requests of a recording by the part they are for', () => {
  const lines = [
    'recorded scale from Drupal 11.5.1: 130 files',
    'Requests sent:',
    '      1  POST    /oauth/token',
    '    718  GET     /jsonapi/node/...',
    '     21  GET     /jsonapi/file/...',
    '   1875  GET     /router/translate-path',
    '     90  GET     /fr/router/translate-path',
    '      3  GET     /jsonapi/views/...',
    '    111  GET     /sites/default/...',
    'Probes of fields a reader cannot see, among the requests above: 331 (331 as the visitor), with answers for 15 types.',
    '  Time: median 11 ms, slowest 527 ms (GET /en/jsonapi)',
    'GET and HEAD requests: 2818. Token requests: 1.',
  ]
  expect(figuresOf(lines, 100)).toEqual({
    requests: { 'other': 1, 'collections': 739, 'router lookups': 1965, 'views and menus': 3, 'public files': 111 },
    total: 2819,
    perSecond: 28.2,
    said: [lines[0], 'Time: median 11 ms, slowest 527 ms (GET /en/jsonapi)'],
    end: lines.at(-1),
  })
})

it('gives no requests for a run that stopped before the table', () => {
  expect(figuresOf(['The config has a problem.'], 1)).toMatchObject({ requests: {}, total: 0, end: 'The config has a problem.' })
})
