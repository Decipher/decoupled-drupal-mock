# Decoupled Drupal mock

[![CI](https://github.com/Decipher/decoupled-drupal-mock/actions/workflows/ci.yml/badge.svg?branch=1.0.x)](https://github.com/Decipher/decoupled-drupal-mock/actions/workflows/ci.yml?query=branch%3A1.0.x)
[![Coverage](https://codecov.io/gh/Decipher/decoupled-drupal-mock/branch/1.0.x/graph/badge.svg)](https://codecov.io/gh/Decipher/decoupled-drupal-mock/branch/1.0.x)
[![npm](https://img.shields.io/npm/v/decoupled-drupal-mock/alpha)](https://www.npmjs.com/package/decoupled-drupal-mock)

**Built by a human using an AI assistant.** Much of the code and documentation in this repository was written with an AI coding assistant, directed and reviewed by its maintainer. The mock's answers are checked against answers recorded from a real Drupal. See [AI use](CONTRIBUTING.md#ai-use).

This package answers requests to Drupal's decoupled APIs without a running Drupal site. It covers JSON:API, Decoupled Router, menus through JSON:API Menu Items, Simple OAuth and Canvas Headless's content API, with answers from a preset: a recording of a real Drupal site. Your tests can call the mock directly, or run it as an HTTP server for a frontend.

It was built for [Druxt](https://druxtjs.org), the decoupled Drupal and Nuxt framework, and works with any client of Drupal's JSON:API.

## Presets

Each preset is a recording of one real Drupal site. Most have a [Druxt example](https://github.com/druxt/druxt-examples) you can open in your browser.

[![The Umami front page: three recipe and article cards under the site header](https://raw.githubusercontent.com/druxt/druxt-example-umami/1.0.x/docs/poster-wide.webp)](https://www.npmjs.com/package/decoupled-drupal-mock-umami)

[**Umami**](https://www.npmjs.com/package/decoupled-drupal-mock-umami) is Drupal's food magazine, in English and Spanish. [Open it in StackBlitz](https://stackblitz.com/github/druxt/druxt-example-umami/tree/1.0.x), or visit [the live site](https://umami.demo.druxtjs.org).

| Dashi                                                                                                                                                                                                                                              | Haven                                                                                                                                                                                                                              |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [![The Dashi front page, with a vegetarian pasta bake recipe at the top](https://raw.githubusercontent.com/druxt/druxt-example-dashi/1.0.x/docs/poster.webp)](https://www.npmjs.com/package/decoupled-drupal-mock-dashi)                           | [![The Haven front page, with a headline about the Amazon over a rainforest photo](https://raw.githubusercontent.com/druxt/druxt-example-haven/1.0.x/docs/poster.webp)](https://www.npmjs.com/package/decoupled-drupal-mock-haven) |
| Drupal CMS's food magazine in Drupal Canvas, in English and Spanish<br>[Preset](https://www.npmjs.com/package/decoupled-drupal-mock-dashi) · [Open in StackBlitz](https://stackblitz.com/github/druxt/druxt-example-dashi/tree/1.0.x?file=DEMO.md) | Drupal CMS's climate non-profit in Drupal Canvas<br>[Preset](https://www.npmjs.com/package/decoupled-drupal-mock-haven) · [Open in StackBlitz](https://stackblitz.com/github/druxt/druxt-example-haven/tree/1.0.x?file=DEMO.md)    |

| Mercury                                                                                                                                                                                                                                                       | Commerce                                                                                                                                                                                                                                                                                |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [![The Mercury front page: the headline "Designed for flexibility, built for speed" on a blue background](https://raw.githubusercontent.com/druxt/druxt-example-mercury/1.0.x/docs/poster.webp)](https://www.npmjs.com/package/decoupled-drupal-mock-mercury) | [![The catalogue: product cards with photos and prices, beside filters for category and price](https://raw.githubusercontent.com/Decipher/decoupled-drupal-mock/1.0.x/docs/images/commerce.webp)](https://www.npmjs.com/package/decoupled-drupal-mock-commerce)                         |
| Drupal CMS's component library in Drupal Canvas<br>[Preset](https://www.npmjs.com/package/decoupled-drupal-mock-mercury) · [Open in StackBlitz](https://stackblitz.com/github/druxt/druxt-example-mercury/tree/1.0.x?file=DEMO.md)                            | Drupal Commerce Kickstart's demo store: 31 products and a blog<br>[Preset](https://www.npmjs.com/package/decoupled-drupal-mock-commerce) · [Open in StackBlitz](https://stackblitz.com/github/druxt/druxt-example-commerce/tree/1.0.x) · [Live shop](https://commerce.demo.druxtjs.org) |

[![LocalGov Drupal's demo site: a wide photo of a lake with a welcome message over it](https://raw.githubusercontent.com/Decipher/decoupled-drupal-mock/1.0.x/docs/images/localgov-wide.webp)](https://www.npmjs.com/package/decoupled-drupal-mock-localgov)

[**LocalGov**](https://www.npmjs.com/package/decoupled-drupal-mock-localgov) is LocalGov Drupal's demo council site: services, guides, directories and alerts, built from paragraphs. It has no Druxt example yet.

[![Open Social's demo community: a welcome banner over the public posts and the upcoming events](https://raw.githubusercontent.com/Decipher/decoupled-drupal-mock/1.0.x/docs/images/opensocial-wide.webp)](https://www.npmjs.com/package/decoupled-drupal-mock-opensocial)

[**Open Social**](https://www.npmjs.com/package/decoupled-drupal-mock-opensocial) is Open Social's demo community: groups, events, topics and posts. Each of its 14 members reads what Drupal lets them read. It has no Druxt example yet.

## Install

To try the mock without installing anything, serve the Umami preset with one command:

```sh
npx decoupled-drupal-mock-umami@alpha --port 3005
```

Point your frontend's Drupal URL at `http://127.0.0.1:3005`, as [Running a frontend against the mock](#running-a-frontend-against-the-mock) shows. Every preset package has a command like this, named after the package, and it takes the same options as `decoupled-drupal-mock serve`. `--help` lists them. Without `--port`, every preset listens on 3005, so give each its own port to run two at once.

The engine and its presets are published to npm as prereleases, under the `alpha` tag:

```sh
npm install --save-dev decoupled-drupal-mock@alpha decoupled-drupal-mock-umami@alpha
```

With Yarn, `yarn add --dev decoupled-drupal-mock@alpha decoupled-drupal-mock-umami@alpha`. Install the engine and a preset at the same version. The preset needs an engine that reads its dump. The preset's default export reads it with `loadDump`, which refuses a dump format the engine cannot read with an error that says so. An alpha can change between releases, so pin the version you test against.

## Terms

- **Preset:** a packaged recording of one Drupal site, such as `decoupled-drupal-mock-umami`. A preset can be named by its package, by its short name (`umami`) or by its build directory.
- **Dump:** the files in a preset that the mock serves. They hold every resource the build recorded, with what a visitor and each recorded account may read of it.
- **Oracle:** real requests with the answers a real Drupal gave them, kept beside the dump. The mock's tests compare its answers with these.
- **Extension:** answers you write by hand, for what the preset does not have. A **scenario** is a set of them, with a name, that a test turns on.

## Packages

- `decoupled-drupal-mock`, the engine. `createDrupal(dump, { baseUrl })` serves the JSON:API index, individual and related resources, and collections with Drupal's filter, sort, page, sparse fieldset and include rules, under each language prefix. Anonymous requests see only what Drupal shows a visitor, with the same resources left out. A signed-in request sees what its account may read, where the build recorded that, and everything otherwise. Router lookups, menus and views are answered from what the build recorded, under each language prefix too. Every answer has the site's cache headers and a `content-language` header.
- `decoupled-drupal-mock-umami`, `-dashi`, `-haven`, `-mercury`, `-commerce`, `-localgov` and `-opensocial`, the [presets](#presets). Each README has its accounts, and [`docs/presets/`](docs/presets) has the detail, such as how to follow a Canvas draft preview.
- `packages/build`, the crawler that records a preset from a running Drupal. It is part of this repository and is not published.

The engine runs on Node, including under a test runner's jsdom environment, and its root entry also runs in a browser or a service worker. `loadDump` and the server need Node, so read the dump there and pass the object to `createDrupal` in the page. `drupal.fetch` and `createMock().fetch` build a `Request` and a `Response`, which Node provides from version 18. On Node 16, and in Jest's jsdom environment on any Node, use the axios entry point or a fetch polyfill.

| Entry point                             | What it holds                                                                         |
| --------------------------------------- | ------------------------------------------------------------------------------------- |
| `decoupled-drupal-mock`                 | `createDrupal`, `createMock`, `relinker` and the types                                |
| `decoupled-drupal-mock/node`            | `loadDump`, to read a build directory                                                 |
| `decoupled-drupal-mock/serve`           | `listen`, the HTTP server                                                             |
| `decoupled-drupal-mock/msw`             | `handlers`, for msw                                                                   |
| `decoupled-drupal-mock/axios`           | `axiosAdapter` and `axiosVerbs`                                                       |
| `decoupled-drupal-mock/testing`         | `startMock` and `withDrupal`, for Vitest, Playwright and other ESM runners            |
| `decoupled-drupal-mock/jest`            | `loadPreset`, `listen`, `spawnMock`, `globalSetup` and the axios helpers, in CommonJS |
| `decoupled-drupal-mock/cypress`         | `spawnMock`, `cypressTasks` and `listen`, in CommonJS                                 |
| `decoupled-drupal-mock/recorded-writes` | Helpers for replaying recorded writes                                                 |
| `decoupled-drupal-mock/cli`             | `presetCommand`, the command a preset package runs, and `serveCommand`                |

## Using the mock in a test

```ts
import { createDrupal } from 'decoupled-drupal-mock';
import umami from 'decoupled-drupal-mock-umami';

const drupal = createDrupal(umami(), { baseUrl: 'https://drupal.test' });
const response = await drupal.fetch('https://drupal.test/jsonapi/node/recipe?filter[status]=1&page[limit]=5');
```

The `baseUrl` is the address your client calls: the links in every answer name it. If your client accepts a `fetch` function, pass it `drupal.fetch`. If your tests use msw, mount the mock's handlers:

```ts
import { http } from 'msw';
import { setupServer } from 'msw/node';
import { handlers } from 'decoupled-drupal-mock/msw';

const server = setupServer(...handlers(drupal, http, 'https://drupal.test'));
beforeAll(() => server.listen());
afterAll(() => server.close());
```

Drupal 11.5.1, and the other releases that fix [SA-CORE-2026-020](https://www.drupal.org/sa-core-2026-020), name what a document leaves out in `meta.omitted` only on a site with `jsonapi.debug` turned on. Pass `jsonapi: { debug: true }`, or `--jsonapi-debug` to `serve`, to answer as one with it on does.

End-to-end suites and browsers need a server:

```sh
npx decoupled-drupal-mock-umami@alpha --port 3005
```

A script can run it in the background instead. `start` returns once the server answers HTTP, so the next command can use the server, and `stop` returns once the port is free. `--yes` stops npx asking before it downloads the package, a question that would hold up a script:

```sh
npx --yes decoupled-drupal-mock-umami@alpha start --port 3005
DRUPAL_BASE_URL=http://127.0.0.1:3005 npm test
npx --yes decoupled-drupal-mock-umami@alpha stop --port 3005
```

`start` takes the options `serve` takes and prints what `serve` prints. Its labels are plain, because its server writes to a log file and not a terminal. A server that exits or does not answer within `--ready-timeout` seconds, 30 unless you say, is stopped, and `start` prints its log and exits with status 1. `status --port 3005` says whether a server runs there, with its preset and process ID, and exits with status 1 when none does. `stop` exits with status 0 when no server was running, so a script can call it twice. A pid file per port, in a directory of your own under the system's temporary directory, ties the three together, and `--pid-file <file>` names another. The engine has the same commands: `decoupled-drupal-mock start umami --port 3005`. They need a POSIX system, and CI runs them on Linux. On Windows, run `serve` in the background yourself.

## Test runner support

Jest (including CommonJS on Node 16 in jsdom), Vitest, Playwright and Cypress each have an entry point and a working example that CI runs. See [Test runners](docs/test-runners.md).

## Extending the mock

If your site has a module with its own endpoints, the preset won't include them. An extension adds them. It can also change one of the mock's recorded answers or make it fail, or call your site back when something is saved:

```js
export default {
  routes: {
    'POST /next/draft-url': ({ json }) =>
      json?.secret === 'test'
        ? { body: { path: json.path, maxAge: 30 } }
        : { status: 422, body: { message: 'Invalid secret.' } },
  },
  scenarios: {
    'drupal-down': { answer: () => ({ status: 503, body: 'Service unavailable' }) },
  },
};
```

```sh
npx decoupled-drupal-mock serve umami --control --extension ./next.mjs
```

`--control` adds the routes a test uses to reset the mock, sign in, turn on scenarios and delay answers, as [Test runners](docs/test-runners.md) describes. Never use it on a shared or public port. See [Extensions](docs/extensions.md). `examples/nextjs` runs a real Next.js site with next-drupal against one.

## Writes and sign-in

The engine accepts POST, PATCH and DELETE requests on JSON:API resources and relationships. It answers them with Drupal's own validation, permission and content moderation errors. It also supports Drupal's cookie sign-in, and Simple OAuth's token, userinfo and authorize endpoints. Each `createDrupal()` keeps its own copy of what it writes, so one test's writes never reach another's, and `reset()` restores the preset. In a test, `tokenFor('editor')` returns a token for the `editor` user directly, without the OAuth flow. It takes the Drupal username.

## Running a frontend against the mock

Any frontend that reads Drupal over HTTP can use the mock's server as its Drupal. Start the server, then point the frontend's Drupal URL at it:

```sh
npx decoupled-drupal-mock-umami@alpha --port 3005
```

It says where it listens, then lists the URLs to start from and the accounts it signs in. `--quiet` prints the first line alone:

```text
umami from Drupal 11.5.1, listening on http://127.0.0.1:3005

  JSON:API (en)     http://127.0.0.1:3005/en/jsonapi
  JSON:API (es)     http://127.0.0.1:3005/es/jsonapi
  Decoupled Router  http://127.0.0.1:3005/router/translate-path?path=/
  Main menu         http://127.0.0.1:3005/en/jsonapi/menu_items/main
  OAuth token       http://127.0.0.1:3005/oauth/token
  Accounts          editor, author, reader
```

The OAuth token endpoint takes a POST. A GET, as a browser sends when you open the link, answers 405.

- Druxt 0.x on Nuxt 2: `druxt.baseUrl: 'http://127.0.0.1:3005'`, or `BASE_URL=http://127.0.0.1:3005` where the site reads it from the environment.
- Next.js with next-drupal: `NEXT_PUBLIC_DRUPAL_BASE_URL=http://127.0.0.1:3005` and `NEXT_IMAGE_DOMAIN=127.0.0.1`.
- Any other client: its base URL.

The images and other files the content links to are included in the preset and served from `/sites/default/files/`. A request for an image style returns the original image. CORS is enabled so a browser-side client can call the server. It allows any origin, without credentials, so a browser on another origin can send a token but not a session cookie. With `--cors-credentials`, the server answers CORS as a Drupal does with `supportsCredentials` on: it names the request's origin and allows credentials. It names only a loopback origin, such as `http://localhost:3000`, unless `--cors-origin <origin>` lists the origins to name, once for each, as Drupal's `allowedOrigins` does. Any other origin, and a sandboxed frame's `null`, doesn't get one back. A browser then sends the mock's session cookie on a request made with `credentials: 'include'`, which `fetch` needs for the sign-in and every request after it. The cookie is `SameSite=Lax` as Drupal's is, so the frontend and the server need the same host name, such as `127.0.0.1` on two ports. Turn CORS off with `--no-cors`. In a devpod or a container, start the server with `--host 0.0.0.0` and forward the port.

A visitor's read from the Umami preset says `max-age=300, public`, so a browser may keep it for five minutes, as it would from the real site. A test that changes an answer while a page is open, such as by turning on a scenario, should ask without the cache, such as with `cache: 'no-store'` on `fetch` or a reload that bypasses it. A token alone isn't enough, because the answer varies by `Cookie` and `X-Consumer-ID` and not by `Authorization`, so a browser can still give back the visitor's copy.

## Fidelity

Each preset includes an oracle: a list of real client requests, with the answers a real Drupal gave. It covers reads as well as writes and sign-in, errors included. The fidelity tests send each request to the engine and compare its answer with Drupal's. For Drupal's themed HTML pages they compare the status and headers, not the markup. All 182 of the Umami preset's read entries match, of which 15 are 404s, 9 are 400s, 3 are 403s and 1 is a 500, and so do all 57 write steps. The other presets each have an oracle of their own. The oracle covers Umami's request list, not every request a client could make.

## Building a preset

A preset can be recorded from any Drupal with JSON:API enabled, including your own site. See [Building a preset](docs/building-a-preset.md).

## Development

The repository has a dev container, for VS Code or [DevPod](https://devpod.sh), with Node, Yarn and the browsers the Playwright and Cypress examples use:

```sh
devpod up github.com/Decipher/decoupled-drupal-mock
```

Inside it, run `yarn install` and `yarn workspace decoupled-drupal-mock build` first, and again after changing branch. Then run the mock's server with `--host 0.0.0.0` so the forwarded port 3005 reaches it:

```sh
node packages/engine/dist/cli.js serve umami --host 0.0.0.0 --port 3005
```

Links in the server's answers use the address you started it with. To use a tunnel, start the tunnel first. Then start the server with the `https://*.trycloudflare.com` address that the tunnel prints:

```sh
yarn tunnel 3005
node packages/engine/dist/cli.js serve umami --port 3005 --base-url https://<printed>.trycloudflare.com
```

The container also forwards port 3000 for a frontend.

[Contributing](CONTRIBUTING.md) covers the checks and how a change gets recorded.

## Licence

GPL-2.0-or-later. This is the licence of all code on drupal.org. The Umami preset must use it too, because it includes Drupal's demo content and configuration.
