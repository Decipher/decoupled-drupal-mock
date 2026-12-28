# decoupled-drupal-mock-umami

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
- 753ced9: The Umami preset answers configuration in the language of its prefix, as Drupal does for a visitor. Under `/es` a recipe's difficulty field is labelled Dificultad, and blocks, menus, views and the other configuration types Umami translates have their Spanish text too. A snapshot of Spanish configuration changes, and English is as it was. The admin account's `preferred_langcode` is now empty under both prefixes.

  alpha.4 recorded the Spanish configuration in English. Umami's interface language negotiation ranks the account's preferred language above the URL prefix, and Drupal applies configuration translations in the interface language. The build read the site as the admin account, which preferred English.

- aef7dfe: Umami, Dashi, Haven and Mercury are recorded again from Drupal 11.5.0 with Decoupled Router 2.1.0. Dashi, Haven and Mercury move to Drupal CMS 2.3.0 with Drupal Canvas 1.14.1, which adds an Empty slot component to each. Mercury's testimonial card has a new active version. Each site was upgraded where it stood, so every UUID is as before.

  Decoupled Router 2.1.0 changes its answer for a `path` under a language's prefix. The entity gains a `langcode`, and `jsonapi.basePath` and `jsonapi.pathPrefix` include the prefix, such as `/en/jsonapi`. A prefixed path to an entity resolves to that language's translation, so `/router/translate-path?path=/es/node/18` now gives the Spanish article. A path without a prefix answers as before.

  Drupal 11.5 also adds the `design_token--design_token` type to each index, and moves the body field's type into the Text with Summary module, so the field's configuration names that module.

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

- 75ad490: The Umami preset is rebuilt from its site for this release's other changes. Every UUID is as alpha.4 had it, so an overlay made against alpha.4's dump still names entities the preset has. The `changed` and `access` times of the admin, editor, author and reader accounts move, and so do the `login` times of the author and the reader. The English filter formats and content language settings come back in a new order. Umami still answers `page[offset]` on every type, because it has no Drupal Canvas.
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

### Patch Changes

- 9402ddb: The engine checks a filter or sort path as JSON:API's field resolver does, from what the build now asks Drupal about each field. A visitor may filter by a field it can't read, such as a user's `name`, unless Drupal refuses it. A path that stops at a relationship, a field the related type doesn't have, a property below a single-property field and a `meta` property Drupal doesn't name each get Drupal's 400. A sort path is checked too. A reference to no entity, such as a root term's `virtual` parent, matches no `id`. A dump built before these probes keeps the older check. The Umami preset is rebuilt with them, and a visitor sees two answers change from alpha.3. A filter on users, or one that crosses into them such as `uid.name`, answers 200 with no data, where alpha.3 answered 403. A sort by a field the visitor may not filter, such as `uid.mail`, is now refused with a 403.
- Updated dependencies [6994148]
- Updated dependencies [9402ddb]
- Updated dependencies [b687550]
- Updated dependencies [b6d77da]
- Updated dependencies [07b0ed4]
- Updated dependencies [7302e8a]
- Updated dependencies [9402ddb]
  - decoupled-drupal-mock@1.0.0-alpha.4

## 1.0.0-alpha.3

### Minor Changes

- bf9630e: A preset package serves itself: `npx decoupled-drupal-mock-umami@alpha --port 3005` runs the Umami preset with nothing installed first. The command takes the same options as `decoupled-drupal-mock serve`, which the engine now exports as `serveCommand` from `decoupled-drupal-mock/cli`.
- b1e010a: **Upgrading from alpha.2:** every UUID, date and user id in the Umami preset changes, so a test, snapshot or fixture that names one needs updating. Look a resource up by its path or title rather than by its UUID.

  The Umami preset is rebuilt from a clean install on Drupal 11.4.11, from released modules only. Every UUID and install time is new, the GraphQL modules are gone, and the build accounts are users 10 to 12. The new recording shows that Decoupled Settings 1.0.0-beta2, the release alpha.2 recorded too, serves no `theme` attribute. Simple OAuth is 6.1.4, the release that fixes SA-CONTRIB-2026-296. The preset records that the site refuses the password grant, as it is not installed. [`presets/umami/REBUILD.md`](https://github.com/Decipher/decoupled-drupal-mock/blob/d2ae82fe7d0102606093d3a3746fd08bc8c48684/presets/umami/REBUILD.md) lists every change.

  The engine answers a Contact Storage message as the new recording shows. A message needs its `subject` and `message` fields and any field its form requires. The answer carries the stored id and an `ip_address` of `127.0.0.1`, as the recorded site gave a local sender, but no relationship links.

  An overlay made against the old dump names UUIDs the new one doesn't have. The repository's `yarn overlay realign` moves it across, as [Overlays](https://github.com/Decipher/decoupled-drupal-mock/blob/1.0.x/docs/overlays.md) describes, but it only changes UUIDs and install times. An index or collection the overlay replaces keeps what the old build served, and its recordings move with it, so a replay still passes. Realignment also matches users by their ids, and the build accounts' ids moved: user 11 was the editor and is now the author. Compare a realigned overlay with a fresh site that runs the same modules and patches on Drupal 11.4.11, and record it again where the two differ.

### Patch Changes

- 978daa8: Both packages declare Node 16 or later in `engines`, list keywords and include their licence. The engine no longer calls `Object.hasOwn`, which Node 16 has only from 16.9, so a filter or a write works on any Node 16. The engine's description no longer names menu linksets, which the Umami preset answers 404.
- eab96d1: `serve`, `presetDir` and everything that names a preset, such as `startMock`, `spawnMock`, `loadPreset` and `globalSetup`, find a preset installed beside the engine when the current directory has none. So `npx -p decoupled-drupal-mock@alpha -p decoupled-drupal-mock-umami@alpha decoupled-drupal-mock serve umami` works from any directory. A preset the current directory has still comes first. A package of the same name that doesn't hold a build, such as the `umami` analytics package, no longer hides the preset, and nor does a directory of the short name that holds no build.
- Updated dependencies [41c22c4]
- Updated dependencies [978daa8]
- Updated dependencies [eab96d1]
- Updated dependencies [bf9630e]
- Updated dependencies [b1e010a]
- Updated dependencies [4de8999]
  - decoupled-drupal-mock@1.0.0-alpha.3

## 1.0.0-alpha.2

### Patch Changes

- 5a15f9b: The packages' npm pages link to the repository, and the engine's has a README.
- Updated dependencies [d0c1845]
- Updated dependencies [c0d1efe]
- Updated dependencies [5a15f9b]
  - decoupled-drupal-mock@1.0.0-alpha.2

## 1.0.0-alpha.1

### Minor Changes

- 02ef512: First release. The mock answers Drupal's JSON:API, Decoupled Router, menu and Simple OAuth requests from a preset recorded from a real Drupal. It runs inside tests, through msw or as an HTTP server, with entry points for Jest, Vitest, Playwright and Cypress, and takes extensions for what a preset does not have. A site with contrib modules or patches records them as an overlay, aligned to the preset from any install of the same site.

### Patch Changes

- Updated dependencies [02ef512]
  - decoupled-drupal-mock@1.0.0-alpha.1
