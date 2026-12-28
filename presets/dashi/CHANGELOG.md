# decoupled-drupal-mock-dashi

## 1.0.0-alpha.7

### Patch Changes

- Updated dependencies [6849279]
- Updated dependencies [ef2648c]
- Updated dependencies [a6aeb8d]
- Updated dependencies [6849279]
- Updated dependencies [ef2648c]
  - decoupled-drupal-mock@1.0.0-alpha.7

## 1.0.0-alpha.6

### Patch Changes

- Updated dependencies [6a00e22]
- Updated dependencies [6a00e22]
- Updated dependencies [6a00e22]
- Updated dependencies [921796d]
- Updated dependencies [ac3056c]
  - decoupled-drupal-mock@1.0.0-alpha.6

## 1.0.0-alpha.5

### Minor Changes

- 88e8944: `serve` and `start` list what a preset answers under the line that says where it listens. The JSON:API index comes first, under each language. Then come Decoupled Router, the main menu, the OAuth token endpoint and the accounts it signs in, for a preset that has them. The links name the base URL, so `--base-url` shows in them. `--quiet` prints the first line alone, which stays as it was. `start` now returns that output too, as `said`, and `serveCommand` returns a function that closes its server.

### Patch Changes

- 3662d03: Each preset is rebuilt, so it records the cache headers its site sends and the oracle holds them. A visitor's read from Umami is kept for 300 seconds and one from Dashi or Haven for 900, all varied by cookie and consumer. Mercury's site doesn't keep a visitor's page, so it answers `must-revalidate, no-cache, private` to everyone, as its Drupal does. The oracle now holds the `content-language` of each read too.
- 9f5a20a: On the Dashi, Haven and Mercury presets, a configuration type answers any `page[offset]` with Drupal's 500, as Drupal Canvas 1.12.0 does. Canvas's config entity query can't take the offset JSON:API gives it. It throws a `TypeError` from `array_slice()`, so on those sites following `links.next` past the first page of components, view displays or image styles fails. An explicit `page[offset]=0` answers 500 too. The first page asked for without `page[offset]`, and a page of content, still answer as before. Umami has no Canvas and pages its configuration as it did.
- aef7dfe: Umami, Dashi, Haven and Mercury are recorded again from Drupal 11.5.0 with Decoupled Router 2.1.0. Dashi, Haven and Mercury move to Drupal CMS 2.3.0 with Drupal Canvas 1.14.1, which adds an Empty slot component to each. Mercury's testimonial card has a new active version. Each site was upgraded where it stood, so every UUID is as before.

  Decoupled Router 2.1.0 changes its answer for a `path` under a language's prefix. The entity gains a `langcode`, and `jsonapi.basePath` and `jsonapi.pathPrefix` include the prefix, such as `/en/jsonapi`. A prefixed path to an entity resolves to that language's translation, so `/router/translate-path?path=/es/node/18` now gives the Spanish article. A path without a prefix answers as before.

  Drupal 11.5 also adds the `design_token--design_token` type to each index, and moves the body field's type into the Text with Summary module, so the field's configuration names that module.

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

- Updated dependencies [c6bc566]
- Updated dependencies [3662d03]
- Updated dependencies [9f5a20a]
- Updated dependencies [88a98be]
- Updated dependencies [5158910]
- Updated dependencies [3985dbb]
- Updated dependencies [d51666c]
- Updated dependencies [cf2e6cf]
- Updated dependencies [5313fd9]
- Updated dependencies [022eb05]
- Updated dependencies [88e8944]
  - decoupled-drupal-mock@1.0.0-alpha.5

## 1.0.0-alpha.4

### Minor Changes

- 6994148: The server runs in the background: `npx decoupled-drupal-mock-umami@alpha start --port 3005` returns once the server answers HTTP, `status --port 3005` says whether it runs, and `stop --port 3005` returns once the port is free. The engine's command has `start`, `status` and `stop` too. Each preset package's `bin.js` now calls `presetCommand` from `decoupled-drupal-mock/cli`.
- b687550: The engine gives Canvas Headless's draft preview on a build that recorded one. An editor's cookie session mints a preview assertion at `/canvas-headless/assertion`, the jwt-bearer grant at `/oauth/token` redeems it once for a preview token, and the content API answers that token with drafts. `/canvas-headless/renew` redirects to the frontend's draft route. The build records a preview with `canvasPreview` in its configuration, and the Dashi preset has one, with an auto-saved edit to its About page.
- 5130f3c: A second preset holds Drupal CMS 2.2.9 with its Dashi site template, recorded from a real install with Drupal Canvas and Canvas Headless. Dashi brings Umami's recipes and articles, in English and Spanish, with their images, tags and authors. The preset answers Canvas pages and nodes through JSON:API and Canvas's content API, and serves itself with `npx decoupled-drupal-mock-dashi@alpha --port 3005`.

### Patch Changes

- 07b0ed4: The build replaces the crawled site's address where a document writes it encoded in a query value, as Drupal Canvas does in an image's `alternateWidths`, and the mock serves those at its own base URL. The Dashi preset is rebuilt with it, so its Canvas images name the mock's address and never the one it was built from. `relinker` is exported for a tool that rewrites an origin the same way.
- Updated dependencies [6994148]
- Updated dependencies [9402ddb]
- Updated dependencies [b687550]
- Updated dependencies [b6d77da]
- Updated dependencies [07b0ed4]
- Updated dependencies [7302e8a]
- Updated dependencies [9402ddb]
  - decoupled-drupal-mock@1.0.0-alpha.4
