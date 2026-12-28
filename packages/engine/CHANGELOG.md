# decoupled-drupal-mock

## 1.0.0-alpha.7

### Minor Changes

- 6849279: A signed-in account reads what Drupal lets it read. A build now signs in each account that its `accountAccess` names and records what it may read, down to the fields and the reason for each refusal. The mock then answers that account's collections, resources, includes, lookups and menus as the site does. An account that `accountAccess` does not name still reads everything in the preset, and so does every account of a preset recorded before this.

### Patch Changes

- ef2648c: A collection of content sorts by a text field whatever its case, as Drupal does. The mock put every capital before the lower-case letters, so "Zebra crossings" came before "allotments". Configuration still sorts by case, which is also Drupal's answer.
- a6aeb8d: New content has the defaults its fields are configured with, so a required field with a default may be left out. A new comment has its author, who may change it and delete it where their permissions allow. Only an account that administers comments may set a comment's author or status, or read one that waits for approval.
- 6849279: Several answers now match Drupal's:

  - A 403 for one resource has Drupal's `source.pointer`, and its `via` link leaves out the query. A 403 for one of its relationships says that the relationship may not be viewed.
  - A sorted list of a type that the reader may not filter is paged before what they may not read is left out.
  - The answer to a `POST` or `PATCH` has the fields that `fields[...]` asks for, and its `self` link keeps the query. New content has its `working-copy` link.
  - A signed-in account that changes something it may not read is refused with a 403, not a 404.
  - `/oauth/userinfo` gives the account's display name as its `name`.

- ef2648c: A resource that a visitor may not read gives Drupal's own refusal when the request has a query, such as `?include=`. Where the recorded refusal names the permission Drupal asks for, the answer names it too, as the same request without the query already did.

## 1.0.0-alpha.6

### Minor Changes

- 921796d: Answer a resource type at the path Drupal serves it at, where that is not the type's name. A module can name a type and give it a path of its own, as Commerce API does: `product--physical` is at `/jsonapi/products/physical`, and `currency`, a type with no bundle in its name, is at `/jsonapi/currencies`. The engine reads each type's path from the recorded index, answers requests there, and writes the same path into the links and errors it builds. A type the index serves elsewhere is no longer answered at the path its name would make, which Drupal answers 404.

### Patch Changes

- 6a00e22: Refuse a malformed filter as Drupal does. The short form with no value, such as `filter[title][operator]=IS NOT NULL`, answers 400, as does a `condition` with no `path`. Both matched before. A filter with a value of its own is always the short form, whatever `condition` or `group` it also carries, and takes its group from `[condition][memberOf]`. A `[memberOf]` beside the value is ignored, as Drupal ignores it. The error for these and for an operator that is not allowed has Drupal's own text, and no `source`, which Drupal doesn't send.
- 6a00e22: Resolve a placeholder in a recorded write or an oracle request by any resource type name Drupal gives, with hyphens or with no bundle, such as `{product-variation--default:0}` and `{currency:0}`. Only a machine name with a bundle was read before, so any other placeholder reached the server as text.
- 6a00e22: Leave content a visitor may not view out of a collection before it pages, where the site's own query does. Commerce's stores work this way. The engine applies it to a preset recorded with `jsonapi.debug` on, for a type whose hidden resources Drupal never named as omitted. Before, such a resource could take a place in the page and be named in `meta.omitted`.
- ac3056c: Decoupled Router's lookup finds a path whose escapes were encoded again for the query, as Drupal does: `/router/translate-path?path=%2Fes%2Ftags%2Fcocci%25C3%25B3n` answers as `path=%2Fes%2Ftags%2Fcocci%C3%B3n` does. It was a 404, so a client that sends a page's path as its URL has it could not open a page with an accent in its alias.

  The lookup also leaves out a query or fragment in the path, as Drupal does: `path=%2Fblog%3Fpage%3D1` finds `/blog`. It was a 404, so the second page of a listing could not be opened by its address.

## 1.0.0-alpha.5

### Minor Changes

- c6bc566: The HTTP server can wait before it answers, so a test can keep a request in flight. `listen()` takes a `delay`: one number of milliseconds for every answer, or a delay for each path. The control routes are never delayed. A client's `delay(ms, path)` sets one over the control routes, so a server from `spawnMock` or `globalSetup` can be slowed too. A path takes the paths under it, with or without a language prefix. `reset()` puts back the delay the server started with, and closing the server answers any request still waiting. In Cypress the task is `drupal:delay`.
- 3662d03: Every answer has the cache headers the recorded site sends: `Cache-Control`, `Vary` and `Expires`. A visitor's GET or HEAD is answered with the site's browser and proxy cache maximum age (`system.performance:cache.page.max_age`), such as `max-age=300, public`. It varies by `Cookie`, which core adds, and by `X-Consumer-ID`, which the Consumers module adds. A JSON:API 400 or 404 for a visitor is answered the same way. A request with a token or a signed-in session, a write, the session token and a server error are answered with `must-revalidate, no-cache, private`. A path no route takes varies by `X-Consumer-ID` alone, as the recorded sites' exception page does. A preset built before this sends none, until it is rebuilt.

  A test that compares an answer's headers whole now also sees `Cache-Control`, `Vary`, `Expires` and `content-language`, so its expected headers need them too.

  An extension's own answer gets these headers as well. A `Cache-Control` the extension sets is kept for a visitor's GET or HEAD. On a request with a token or a session, a write, or an answer of 500 or more, it is kept only when it says `no-store` or `private`, and otherwise the answer gets the site's private headers.

- 5158910: `listen` is exported from `decoupled-drupal-mock/jest` and `decoupled-drupal-mock/cypress` too, which are the same CommonJS entry. A CommonJS suite can serve over real HTTP from its own process. A suite that used `spawnMock` only to get a server, or an `import()` of `decoupled-drupal-mock/serve`, can call `listen` directly. An extension added with `use()` then runs in the test's process, so it can close over a test's own state, and a Jest spy works as one. With `rebase: true`, `listen(drupal, 0)` sets the engine's base URL to the port it bound. A suite can then make the engine first and listen second, with every link naming the server's own URL. The `Drupal` type gains `rebase(url)`, which sets the base URL by itself.
- 88e8944: `serve` and `start` list what a preset answers under the line that says where it listens. The JSON:API index comes first, under each language. Then come Decoupled Router, the main menu, the OAuth token endpoint and the accounts it signs in, for a preset that has them. The links name the base URL, so `--base-url` shows in them. `--quiet` prints the first line alone, which stays as it was. `start` now returns that output too, as `said`, and `serveCommand` returns a function that closes its server.

### Patch Changes

- 9f5a20a: On the Dashi, Haven and Mercury presets, a configuration type answers any `page[offset]` with Drupal's 500, as Drupal Canvas 1.12.0 does. Canvas's config entity query can't take the offset JSON:API gives it. It throws a `TypeError` from `array_slice()`, so on those sites following `links.next` past the first page of components, view displays or image styles fails. An explicit `page[offset]=0` answers 500 too. The first page asked for without `page[offset]`, and a page of content, still answer as before. Umami has no Canvas and pages its configuration as it did.
- 88a98be: The Canvas content API answers in the language of the page it is asked for, as Canvas does. `/canvas/content-api?requestUri=/es/home` answers `content-language: es`, where it answered `en`, the language of the API's own unprefixed path. A page Canvas does not know is answered in its prefix's language too, and a prefix the site has no language for in the default language.
- 3985dbb: Every answer has a `content-language` header, as Drupal's `FinishResponseSubscriber` sends one. Drupal names the negotiated interface language there, which for a visitor is the language of the URL prefix, or the default language when there is none. The header follows the request's prefix, not the content, so an unprefixed router lookup for a Spanish path answers `content-language: en`. An encoded prefix such as `/%65s` counts as `/es`, because Drupal decodes the path before it reads the prefix. An extension's own answer gets the header too, and any `content-language` it sets is replaced. A client that reads the header on an unprefixed request now finds the site's default language. Under a prefix it names that prefix's language instead.
- d51666c: A signed-in account is answered in its own language where the site ranks that above the URL prefix, as Umami does. Drupal translates configuration into the interface language and names it in `content-language`, while content keeps the language of the prefix. With the token of Umami's `editor`, who prefers English, `/es/jsonapi/field_config/field_config` labels a recipe's difficulty field Difficulty and answers `content-language: en`, and a recipe under `/es` is still in Spanish. A visitor, and an account with no language of its own, are answered in the prefix's language as before. The build records the site's interface detection order in the manifest's `negotiation`, and the Umami preset is rebuilt with it. A site whose `language-selected` method names a language records that too, and the engine answers in it when no method ranked above it decides. A dump built before it is answered in the prefix's language. Recorded scripts keep the `content-language` Drupal answered with too.
- cf2e6cf: Decoupled Router answers under each language's prefix, as Decoupled Router 2.1.0 does on the recorded sites. In alpha.4 every lookup under a prefix was an HTML 404. Now a path the build recorded answers 200 in the prefix's language. On Umami `/es/router/translate-path?path=/recipes/borscht-con-costillas-de-cerdo` gives the Spanish recipe, and on Dashi `/es/router/translate-path?path=/recipes` gives the Spanish recipes page. A path the build has no record of gets Decoupled Router's JSON 404 under a prefix too.

  The router's own URL sets the language of the answer, and for a view or any other page it sets the language of the lookup too. Decoupled Router drops any language's prefix from `path` and resolves the rest in the router's language. So on Umami `/es/router/translate-path?path=/es/recipes` gives the Spanish recipes page, while `/router/translate-path?path=/es/recipes` and `/en/router/translate-path?path=/es/recipes` give the English one.

  An entity is the exception. A `path` under a language's prefix resolves to the entity in that language, under any router. So `/en/router/translate-path?path=/es/recipes/borscht-con-costillas-de-cerdo` gives the Spanish recipe, with `content-language: en`.

  A prefixed lookup never falls back to the unprefixed answer. An overlay recorded before alpha.5 holds only unprefixed lookups, so under a prefix the preset's stock answer applies, not the overlay's. Record the overlay again with the preset's current `oracle.txt` to cover the prefixed lookups.

- 5313fd9: A preset package's command answers `--help` and `-h` with its usage and exits, where it used to start a server on port 3005. The usage names the package's command and its default port. It also describes the `start`, `status` and `stop` commands. The engine's `decoupled-drupal-mock` command answers `--help` the same way, with or without a command. An option a command does not take now stops it with a message that names the option, where it used to be ignored. `serve`, `start`, `status` and `stop` take the same options as before, and one parser reads them for the engine's command and every preset's.

  A script that passed an option a command doesn't take now stops where it used to run. `serve` refuses `--pid-file` and `--ready-timeout`, which belong to `start`, `status` and `stop`. Give a value after a space, as `--port 3006`, because `--port=3006` is refused. An option given without its value, such as `--port` at the end of a line, stops with what it needs, where it used to fall back to its default.

  `presetCommand` gives back the function that closes the server when it serves, as `serveCommand` does.

- 022eb05: Umami, Dashi, Haven and Mercury are recorded again from Drupal 11.5.1 with JSON:API Resources 1.10.0, the releases that fix [SA-CORE-2026-020](https://www.drupal.org/sa-core-2026-020) and [SA-CONTRIB-2026-0417](https://www.drupal.org/sa-contrib-2026-0417). Each site was upgraded where it stood, so every UUID is as before.

  The engine answers as those releases do. A JSON:API document no longer lists the resources it left out in `meta.omitted`, because Drupal now shows them only on a site that turns on `jsonapi.debug`. The new `jsonapi: { debug: true }` option, and `--jsonapi-debug` on `serve`, answer as one with it on does. A list that is filtered, or sorted by anything but its ID or UUID, leaves out what the user may not view before it pages, so the page is full. So does a list of configuration, except for what Drupal reads into the page and refuses only then, such as a Views block on Umami that every user is refused. A media type, and other configuration a visitor sees only the label of, is listed only while the filter and the sort name nothing but its label and UUID, so filtering media types by `status` answers an empty list. A list in ID order still pages first, so a resource the user may not view still takes its place.

  A dump built from an earlier release, or from 10.6.23, 11.4.14 or 12.0.0, is answered as before, with `meta.omitted`.

  The build needs `jsonapi.debug` on for a site on 10.6.24, 11.4.15, 11.5.1, 12.0.1 or later, since it learns from the omissions which resources hold a place in a page without being served.

## 1.0.0-alpha.4

### Minor Changes

- 6994148: The server runs in the background: `npx decoupled-drupal-mock-umami@alpha start --port 3005` returns once the server answers HTTP, `status --port 3005` says whether it runs, and `stop --port 3005` returns once the port is free. The engine's command has `start`, `status` and `stop` too. Each preset package's `bin.js` now calls `presetCommand` from `decoupled-drupal-mock/cli`.
- 9402ddb: The engine answers Canvas Headless's content API from a build of a site that runs it: `/canvas/content-api` for each path the build recorded, Canvas's own 404 for any other path and its 400 for a `requestUri` that is not site-relative, plus `/canvas/content-api/entity` and `/canvas/api/v0/site-data`. A visitor's filtered collection of a type no module lets a visitor filter, such as `canvas_page` or `user`, now answers with nothing, as JSON:API's query guard does, when the build recorded that.
- b687550: The engine gives Canvas Headless's draft preview on a build that recorded one. An editor's cookie session mints a preview assertion at `/canvas-headless/assertion`, the jwt-bearer grant at `/oauth/token` redeems it once for a preview token, and the content API answers that token with drafts. `/canvas-headless/renew` redirects to the frontend's draft route. The build records a preview with `canvasPreview` in its configuration, and the Dashi preset has one, with an auto-saved edit to its About page.
- b6d77da: The server answers CORS with credentials when it runs with `--cors-credentials`, or with `credentials: true` in `listen`'s options. It names the request's origin instead of `*` and allows credentials, as a Drupal does with `supportsCredentials` in its `cors.config`, so a browser on another origin can send the mock's session cookie. It names only a loopback origin, unless `--cors-origin`, or `origins` in `listen`'s options, lists the origins to name. `start` takes the options too.
- 7302e8a: An extension's handler gets `now()`, which returns the mock's time in milliseconds. `advanceTime(seconds)` moves it on and `reset()` puts it back, so what an extension expires, such as a preview token, runs on the mock's own clock.
- 9402ddb: The engine checks a filter or sort path as JSON:API's field resolver does, from what the build now asks Drupal about each field. A visitor may filter by a field it can't read, such as a user's `name`, unless Drupal refuses it. A path that stops at a relationship, a field the related type doesn't have, a property below a single-property field and a `meta` property Drupal doesn't name each get Drupal's 400. A sort path is checked too. A reference to no entity, such as a root term's `virtual` parent, matches no `id`. A dump built before these probes keeps the older check. The Umami preset is rebuilt with them, and a visitor sees two answers change from alpha.3. A filter on users, or one that crosses into them such as `uid.name`, answers 200 with no data, where alpha.3 answered 403. A sort by a field the visitor may not filter, such as `uid.mail`, is now refused with a 403.

### Patch Changes

- 07b0ed4: The build replaces the crawled site's address where a document writes it encoded in a query value, as Drupal Canvas does in an image's `alternateWidths`, and the mock serves those at its own base URL. The Dashi preset is rebuilt with it, so its Canvas images name the mock's address and never the one it was built from. `relinker` is exported for a tool that rewrites an origin the same way.

## 1.0.0-alpha.3

### Minor Changes

- bf9630e: A preset package serves itself: `npx decoupled-drupal-mock-umami@alpha --port 3005` runs the Umami preset with nothing installed first. The command takes the same options as `decoupled-drupal-mock serve`, which the engine now exports as `serveCommand` from `decoupled-drupal-mock/cli`.
- b1e010a: **Upgrading from alpha.2:** every UUID, date and user id in the Umami preset changes, so a test, snapshot or fixture that names one needs updating. Look a resource up by its path or title rather than by its UUID.

  The Umami preset is rebuilt from a clean install on Drupal 11.4.11, from released modules only. Every UUID and install time is new, the GraphQL modules are gone, and the build accounts are users 10 to 12. The new recording shows that Decoupled Settings 1.0.0-beta2, the release alpha.2 recorded too, serves no `theme` attribute. Simple OAuth is 6.1.4, the release that fixes SA-CONTRIB-2026-296. The preset records that the site refuses the password grant, as it is not installed. [`presets/umami/REBUILD.md`](https://github.com/Decipher/decoupled-drupal-mock/blob/d2ae82fe7d0102606093d3a3746fd08bc8c48684/presets/umami/REBUILD.md) lists every change.

  The engine answers a Contact Storage message as the new recording shows. A message needs its `subject` and `message` fields and any field its form requires. The answer carries the stored id and an `ip_address` of `127.0.0.1`, as the recorded site gave a local sender, but no relationship links.

  An overlay made against the old dump names UUIDs the new one doesn't have. The repository's `yarn overlay realign` moves it across, as [Overlays](https://github.com/Decipher/decoupled-drupal-mock/blob/1.0.x/docs/overlays.md) describes, but it only changes UUIDs and install times. An index or collection the overlay replaces keeps what the old build served, and its recordings move with it, so a replay still passes. Realignment also matches users by their ids, and the build accounts' ids moved: user 11 was the editor and is now the author. Compare a realigned overlay with a fresh site that runs the same modules and patches on Drupal 11.4.11, and record it again where the two differ.

### Patch Changes

- 41c22c4: The engine's `bin` path drops its leading `./`. With it, `npm publish` on npm 11 removes the command from the manifest it publishes.
- 978daa8: Both packages declare Node 16 or later in `engines`, list keywords and include their licence. The engine no longer calls `Object.hasOwn`, which Node 16 has only from 16.9, so a filter or a write works on any Node 16. The engine's description no longer names menu linksets, which the Umami preset answers 404.
- eab96d1: `serve`, `presetDir` and everything that names a preset, such as `startMock`, `spawnMock`, `loadPreset` and `globalSetup`, find a preset installed beside the engine when the current directory has none. So `npx -p decoupled-drupal-mock@alpha -p decoupled-drupal-mock-umami@alpha decoupled-drupal-mock serve umami` works from any directory. A preset the current directory has still comes first. A package of the same name that doesn't hold a build, such as the `umami` analytics package, no longer hides the preset, and nor does a directory of the short name that holds no build.
- 4de8999: A type change only: `WriteScript` and its steps type `as` as `Runner`, which names `anonymous`, the visitor who sends no credentials.

## 1.0.0-alpha.2

### Minor Changes

- d0c1845: The root entry imports no Node built-in, so `createDrupal` runs in a browser or a service worker over a dump read in Node.

### Patch Changes

- c0d1efe: The engine's build clears `dist` first, so a package built after another branch has no files left over from it.
- 5a15f9b: The packages' npm pages link to the repository, and the engine's has a README.

## 1.0.0-alpha.1

### Minor Changes

- 02ef512: First release. The mock answers Drupal's JSON:API, Decoupled Router, menu and Simple OAuth requests from a preset recorded from a real Drupal. It runs inside tests, through msw or as an HTTP server, with entry points for Jest, Vitest, Playwright and Cypress, and takes extensions for what a preset does not have. A site with contrib modules or patches records them as an overlay, aligned to the preset from any install of the same site.
