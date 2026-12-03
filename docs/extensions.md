# Extensions

An extension gives the mock what a preset cannot record, such as a contributed module's endpoints or a failure. It is a plain object:

```js
export default {
  name: 'my-module',
  routes: { 'GET /api/:id/thing': ({ params }) => ({ body: { id: params.id } }) },
  answer: (request, next) => next(),
  fixtures: { en: { 'node--thing': [] } },
  onWrite: ({ resource, send }) => send('http://localhost:3000/api/revalidate'),
  scenarios: { down: { answer: () => ({ status: 503 }) } },
};
```

## Loading an extension

| Where                   | How                                                                                                                                                                          |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| In the test process     | `createMock(dump, { extensions })` from `decoupled-drupal-mock`, `loadPreset('umami', { extensions })` from `/jest`, or `startMock('umami', { extensions })` from `/testing` |
| In one test, in process | `mock.drupal.use(extension)`. It cannot add `fixtures` or an `overlay`, and `reset()` drops it                                                                               |
| Playwright              | `withDrupal(test, 'umami', { extensions })` from `/testing`                                                                                                                  |
| Another process         | `serve umami --control --extension ./file.mjs`, or `spawnMock('umami', { extensions: ['./file.mjs'] })` from `/jest` or `/cypress`, with the file's default export           |

An extension does not have to live in this repository. A file in a module's own package works too, when it imports nothing from the mock: `--extension ./node_modules/my-module/mock.mjs`.

Functions cannot be passed to a server in another process. Give the server an extension file instead, and turn on its scenarios from the test with `scenario(name)`.

## Routes, answers, fixtures and call-backs

- **`routes`:** new endpoints, by `METHOD /path`. `:name` matches one segment and `ANY` matches every method. A language prefix is matched for you and given as `prefix`.
- **`answer`:** sees every request. Return what `next()` gives, change it, or replace it.
- **`fixtures`:** resources by language and type, which read and write like the dump's own. A fixture appears in its type's collection and in every list built from that collection. A block added to a region appears in that region's block list.
- **`overlay`:** what a recording of the site with a module or a patch answers differently. You record one from your own site and pass its path in `overlays: ['./overlays/my-patch.json.gz']` on `loadPreset`, `startMock`, `spawnMock` or `withDrupal`, or with `--overlay` on the CLI. See [Overlays](overlays.md).
- **`onWrite`:** runs after a successful JSON:API write. `send` calls another service, and `sent()` holds the result.
- **`scenarios`:** sets of `routes`, `answer` and `onWrite` under a name, off until a test turns them on.

A handler gets `method`, `url`, `path`, `route`, `prefix`, `params`, `query`, `headers`, `body`, `json`, `state`, `drupal` and `now`. `state` is a `Map` shared across requests until `reset()`. `now()` gives the mock's time in milliseconds, which `advanceTime` moves and `reset()` puts back, so a token or a draft an extension expires runs on the same clock as the mock's own tokens. `drupal.handle(...)` sends a request to the mock with the fixtures applied and every extension skipped. A handler can use it to read its own URL without calling itself. An `onWrite` handler runs after a JSON:API write that the mock itself carried out succeeds. If the handler throws, the error is recorded on that request in `requests()`, and the write is kept.

An answer has `status`, `headers` and `body`. A body that is not a string is sent as JSON. It gets the `content-language` and the cache headers Drupal would send, as every answer does, and a `content-language` the handler sets is replaced. A `Cache-Control` the handler sets itself is kept for a visitor's GET or HEAD. For a request with a token or a session, a write, or an answer of 500 or more, it is kept only when it says `no-store` or `private`, and otherwise the answer gets the site's private headers. That rule is the mock's own, and keeps a shared cache from storing one user's answer for another. Drupal replaces a cacheable response's own `Cache-Control` on those requests, and a plain response keeps its own on every request.

## Answers are synchronous

The engine answers synchronously, so a Jest spy can return its answers, and an extension's handlers must be synchronous too. If a handler returns a promise, the request fails with an error that names the handler. To reach a slower service, use `send` in `onWrite`. `send` calls the global `fetch`, so where there is none, on Node 16 or in Jest's jsdom environment, it records an error in `sent()` instead of calling the service.

## Extensions and fidelity

An extension's answers are written by hand, unless they are a recorded overlay. The mock's fidelity claim covers what a build recorded from a real Drupal and nothing else an extension answers, so write down where each answer came from, and record it from a real site when you can.

## Examples

- [`examples/extensions/next.mjs`](../examples/extensions/next.mjs) answers the `next` module's draft endpoint and revalidates on a save. [`examples/nextjs`](../examples/nextjs) runs it.
- [`examples/extensions/node-preview.mjs`](../examples/extensions/node-preview.mjs) answers JSON:API Node Preview's request for an unsaved node. [`examples/vitest`](../examples/vitest) runs it.
