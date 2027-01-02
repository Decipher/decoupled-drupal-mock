# Decoupled Drupal mock

[![CI](https://github.com/Decipher/decoupled-drupal-mock/actions/workflows/ci.yml/badge.svg?branch=1.0.x)](https://github.com/Decipher/decoupled-drupal-mock/actions/workflows/ci.yml?query=branch%3A1.0.x)
[![Coverage](https://codecov.io/gh/Decipher/decoupled-drupal-mock/branch/1.0.x/graph/badge.svg)](https://codecov.io/gh/Decipher/decoupled-drupal-mock/branch/1.0.x)
[![npm](https://img.shields.io/npm/v/decoupled-drupal-mock/alpha)](https://www.npmjs.com/package/decoupled-drupal-mock)

Built by a human using an AI assistant. Much of the code and documentation was written with an AI coding assistant, directed and reviewed by its maintainer. The mock's answers are checked against answers recorded from a real Drupal. See [AI use](docs/ai-use.md).

This package answers requests to Drupal's decoupled APIs without a running Drupal site. It covers JSON:API, Decoupled Router, menus through JSON:API Menu Items, Simple OAuth and Canvas Headless's content API, with answers from a snapshot: a recording of a real Drupal site. Use one of the presets, or record a site of your own. Your tests can call the mock directly, or run it as an HTTP server for a frontend.

It was built for [Druxt](https://druxtjs.org), the decoupled Drupal and Nuxt framework, and works with any client of Drupal's JSON:API.

## Presets

Each preset is a recording of one real Drupal site. The pictures are of its [Druxt example](https://github.com/druxt/druxt-examples), a frontend that runs on the recording. Open Social's is still being built.

<!-- One small table for each preset, so that they wrap on a phone. The captions
     have the same number of lines, so that the rows line up, and no line is
     wider than its picture, so that the tables are one width. -->

<table align="left">
  <tr>
    <td>
      <a href="https://www.npmjs.com/package/decoupled-drupal-mock-umami"><img width="246" src="https://raw.githubusercontent.com/druxt/druxt-example-umami/1.0.x/docs/poster.webp" alt="The Umami front page: recipe cards under the magazine's name"></a><br>
      <strong><a href="https://www.npmjs.com/package/decoupled-drupal-mock-umami">Umami</a></strong><br>
      Drupal's food magazine,<br>
      in English and Spanish<br>
      <a href="https://stackblitz.com/github/druxt/druxt-example-umami/tree/1.0.x">Open in StackBlitz</a> · <a href="https://umami.demo.druxtjs.org">Live site</a>
    </td>
  </tr>
</table>

<table align="left">
  <tr>
    <td>
      <a href="https://www.npmjs.com/package/decoupled-drupal-mock-commerce"><img width="246" src="https://raw.githubusercontent.com/druxt/druxt-example-commerce/1.0.x/docs/poster.webp" alt="The shop's front page: its welcome banner under a search box"></a><br>
      <strong><a href="https://www.npmjs.com/package/decoupled-drupal-mock-commerce">Commerce</a></strong><br>
      Commerce Kickstart's store:<br>
      31 products and a blog<br>
      <a href="https://stackblitz.com/github/druxt/druxt-example-commerce/tree/1.0.x">Open in StackBlitz</a> · <a href="https://commerce.demo.druxtjs.org">Live site</a>
    </td>
  </tr>
</table>

<table align="left">
  <tr>
    <td>
      <a href="https://www.npmjs.com/package/decoupled-drupal-mock-localgov"><img width="246" src="https://raw.githubusercontent.com/druxt/druxt-example-localgov/1.0.x/docs/poster.webp" alt="The council's front page, with a welcome heading above a photo of a lake"></a><br>
      <strong><a href="https://www.npmjs.com/package/decoupled-drupal-mock-localgov">LocalGov</a></strong><br>
      LocalGov's demo council:<br>
      its services and guides<br>
      <a href="https://github.com/druxt/druxt-example-localgov">Druxt example</a>
    </td>
  </tr>
</table>

<table align="left">
  <tr>
    <td>
      <a href="https://www.npmjs.com/package/decoupled-drupal-mock-opensocial"><img width="246" src="https://raw.githubusercontent.com/Decipher/decoupled-drupal-mock/1.0.x/docs/images/opensocial.webp" alt="A member's front page: their profile beside posts and events"></a><br>
      <strong><a href="https://www.npmjs.com/package/decoupled-drupal-mock-opensocial">Open Social</a></strong><br>
      A community of 14 members,<br>
      with groups and events<br>
      <a href="https://github.com/Decipher/decoupled-drupal-mock/blob/1.0.x/docs/presets/opensocial.md">What it holds</a>
    </td>
  </tr>
</table>

<table align="left">
  <tr>
    <td>
      <a href="https://www.npmjs.com/package/decoupled-drupal-mock-haven"><img width="246" src="https://raw.githubusercontent.com/druxt/druxt-example-haven/1.0.x/docs/poster.webp" alt="The Haven front page, with a rainforest behind its headline"></a><br>
      <strong><a href="https://www.npmjs.com/package/decoupled-drupal-mock-haven">Haven</a></strong><br>
      A climate non-profit,<br>
      in Drupal CMS and Canvas<br>
      <a href="https://stackblitz.com/github/druxt/druxt-example-haven/tree/1.0.x?file=DEMO.md">Open in StackBlitz</a>
    </td>
  </tr>
</table>

<table align="left">
  <tr>
    <td>
      <a href="https://www.npmjs.com/package/decoupled-drupal-mock-mercury"><img width="246" src="https://raw.githubusercontent.com/druxt/druxt-example-mercury/1.0.x/docs/poster.webp" alt="The Mercury front page, with a white headline on deep blue"></a><br>
      <strong><a href="https://www.npmjs.com/package/decoupled-drupal-mock-mercury">Mercury</a></strong><br>
      Drupal CMS's components,<br>
      in Drupal Canvas<br>
      <a href="https://stackblitz.com/github/druxt/druxt-example-mercury/tree/1.0.x?file=DEMO.md">Open in StackBlitz</a>
    </td>
  </tr>
</table>

<table align="left">
  <tr>
    <td>
      <a href="https://www.npmjs.com/package/decoupled-drupal-mock-dashi"><img width="246" src="https://raw.githubusercontent.com/druxt/druxt-example-dashi/1.0.x/docs/poster.webp" alt="The Dashi front page: a featured pasta bake recipe"></a><br>
      <strong><a href="https://www.npmjs.com/package/decoupled-drupal-mock-dashi">Dashi</a></strong><br>
      Drupal CMS's food magazine,<br>
      in English and Spanish<br>
      <a href="https://stackblitz.com/github/druxt/druxt-example-dashi/tree/1.0.x?file=DEMO.md">Open in StackBlitz</a>
    </td>
  </tr>
</table>

<br clear="all">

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

With Yarn, `yarn add --dev decoupled-drupal-mock@alpha decoupled-drupal-mock-umami@alpha`. Install the engine and a preset at the same version. The preset's default export reads its snapshot with `loadDump`, which stops with an error when the engine is too old to read that format. An alpha can change between releases, so pin the version you test against.

## Terms

- **Snapshot:** a recording of one Drupal site at one time, as a folder of files that the mock serves. It holds every resource that was recorded, with what a visitor and each recorded account may read of it.
- **Preset:** a snapshot of a stock site that this project publishes as a package, such as `decoupled-drupal-mock-umami`. Name one by its package or by its short name, `umami`. Where a command or a function takes a preset, it takes the folder of a snapshot too.
- **Recorded requests:** real requests with the answers a real Drupal gave them, kept beside a snapshot. Comparing the mock's answers with these shows whether it answers as the site did.
- **Extension:** answers you write by hand, for what the snapshot does not have. A **scenario** is a set of them, with a name, that a test turns on.

## Packages

- `decoupled-drupal-mock`, the engine. `createDrupal(dump, { baseUrl })` serves the JSON:API index, individual and related resources, and collections with Drupal's filter, sort, page, sparse fieldset and include rules, under each language prefix. Anonymous requests see only what Drupal shows a visitor, with the same resources left out. A signed-in request sees what its account may read, where that was recorded, and everything otherwise. Router lookups, menus and views are answered from the recording, under each language prefix too. Every answer has the site's cache headers and a `content-language` header.
- `decoupled-drupal-mock-umami`, `-dashi`, `-haven`, `-mercury`, `-commerce`, `-localgov` and `-opensocial`, the [presets](#presets). Each README has its accounts, and [`docs/presets/`](docs/presets) has the detail, such as how to follow a Canvas draft preview.
- `decoupled-drupal-mock-snapshot`, which [records a site of your own](#recording-your-own-site) into a snapshot. It needs Node 20.

The engine runs on Node, including under a test runner's jsdom environment, and its root entry also runs in a browser or a service worker. `loadDump` and the server need Node, so read the snapshot there and pass the object to `createDrupal` in the page. `drupal.fetch` and `createMock().fetch` build a `Request` and a `Response`, which Node provides from version 18. On Node 16, and in Jest's jsdom environment on any Node, use the axios entry point or a fetch polyfill.

| Entry point                             | What it holds                                                                         |
| --------------------------------------- | ------------------------------------------------------------------------------------- |
| `decoupled-drupal-mock`                 | `createDrupal`, `createMock`, `relinker` and the types                                |
| `decoupled-drupal-mock/node`            | `loadDump`, to read a snapshot's folder                                               |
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

Each preset is checked against recorded requests: a list of real client requests, with the answers a real Drupal gave. It covers reads as well as writes and sign-in, errors included. The fidelity tests send each request to the engine and compare its answer with Drupal's. For Drupal's themed HTML pages they compare the status and headers, not the markup. All 182 of the Umami preset's recorded reads match, of which 15 are 404s, 9 are 400s, 3 are 403s and 1 is a 500, and so do all 57 write steps. The other presets each have a list of their own. A list covers the requests that are in it, not every request a client could make.

## Recording your own site

Record any Drupal that has JSON:API enabled, then build and test its frontend without the site:

```sh
npx decoupled-drupal-mock-snapshot@alpha init
```

It asks about the site, writes a config and can start the recording. Recording only reads the site, and personal values that the tool knows are left out or replaced before a file is written.

- [Recording your own site](docs/snapshot-guide.md) goes from the first recording to serving it. [Writing a config](docs/init.md) explains the questions.
- [Sanitizing a snapshot](docs/sanitization.md) says what is left out and replaced, and what the tool can't find.
- [How large a site](docs/scale.md) has what recordings of up to 100,000 nodes took, and how to choose limits.
- [Checking a Drupal update](docs/drupal-updates.md) shows what an update changed in your API. [Comparing snapshots](docs/comparing.md) has the details.
- [Handing on a snapshot](docs/handing-on.md) compares the ways to share one, with pipelines for GitLab and GitHub. [Packing a snapshot](docs/packing.md) makes a package of it.

The presets themselves are made as [Recording a preset](docs/preset-guide.md) describes.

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
