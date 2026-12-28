# Inside the recorder

`packages/build` records a Drupal site into a dump. This page is for changing that code. [Building a preset](building-a-preset.md) is for running it.

Requests are sent from one file, `site/client.ts`. A client in read-only mode refuses anything but a GET, a HEAD or the token request before it leaves. Processes are started in `site/drush.ts`, and files are written under `write/`. ESLint refuses each of those anywhere else in the recorder, so there is one place to read for each.

## The modules

The paths are under `packages/build/src`. The rules are in [`eslint.config.js`](../eslint.config.js). A boundary marked review is left to whoever reviews the change.

| Module              | What it owns                                                                    | What it must not do                                      | What holds it to that                           |
| ------------------- | ------------------------------------------------------------------------------- | -------------------------------------------------------- | ----------------------------------------------- |
| `cli.ts`            | The command: it reads the config, asks drush its questions and starts the crawl | Send a request, run a process or write a file            | The import rules, and the ban on `fetch`        |
| `config/`           | The config's schema, its checks, its old keys and its environment references    | Send a request, run a process or write a file            | The import rules, and the ban on `fetch`        |
| `crawl.ts`          | One whole build: it joins `record/` to `authoring/` and makes the manifest      | Send a request, run a process or write a file            | The import rules, and the ban on `fetch`        |
| `site/client.ts`    | Every HTTP request, which ones its mode allows, and renewing the token on a 401 | Run a process or write a file                            | `no-restricted-imports`                         |
|                     |                                                                                 | Decide what an answer means                              | Review                                          |
| `site/token.ts`     | The build's token, and how one is asked for                                     | Decide when to renew it, or send the request itself      | Review, and the ban on `fetch`                  |
| `site/pace.ts`      | The delay between requests, and the waits and tries after a 429 or a 503        | Send a request itself                                    | The ban on `fetch`                              |
| `site/ledger.ts`    | The count of what was sent, by method and path family                           | Send a request, or keep a query value                    | The ban on `fetch`, and `client.test.ts`        |
| `site/errors.ts`    | The client's failures that stop a whole build                                   | Name a query, a header or a body                         | Review                                          |
| `site/drush.ts`     | Every process the recorder starts, which is always the site's drush             | Send a request or write a file                           | `no-restricted-imports`, and the ban on `fetch` |
| `record/`           | What is read from the site, and the order it is read in                         | Import `authoring/` or `site/drush.ts`                   | `no-restricted-imports`                         |
|                     |                                                                                 | Send anything but a GET, after the request for its token | `read-only.test.ts`                             |
| `authoring/`        | Everything that signs an account in or changes the site's content               | Clear the site's `flood` table                           | Review                                          |
| `write/snapshot.ts` | Every file of the dump and its oracle, with their hashes                        | Send a request or run a process                          | `no-restricted-imports`, and the ban on `fetch` |
|                     |                                                                                 | Decide what is recorded                                  | Review                                          |
| `accounts.ts`       | The PHP that creates the accounts and consumers, for `site/drush.ts` to run     | Run it                                                   | `no-restricted-imports`                         |
| `phantom.ts`        | Reading an entity that JSON:API refuses everyone, through drush                 | Run drush itself: it is given a function that does       | `no-restricted-imports`                         |
| `negotiation.ts`    | The order the site detects its interface language in                            | Run drush itself: it is given a function that does       | `no-restricted-imports`                         |
| `composer.ts`       | The modules and patches the site's composer files name                          | Write to them                                            | `no-restricted-imports`                         |

`overlay.ts`, `dump-diff.ts` and `rebuild-summary.ts` work on finished builds and are not part of the recorder. `overlay.ts` may write files, and `rebuild-summary.ts` may also run git and tar. The lint config exempts those two by name.

ESLint also limits the length of a file and of a function, and a function's complexity. The limits were measured from the code and only go down. Split a function that passes one.

## Inside `record/` and `authoring/`

| File                          | What it owns                                                                    |
| ----------------------------- | ------------------------------------------------------------------------------- |
| `record/index.ts`             | The order the parts run in                                                      |
| `record/context.ts`           | What the parts share, and the first requests of a build                         |
| `record/indexes.ts`           | Each language's JSON:API index                                                  |
| `record/collections.ts`       | Every type an index links, and which types are left out                         |
| `record/pages.ts`             | One collection, read to its last page, and the second try of a page that failed |
| `record/access.ts`            | What a visitor or an account may read of each type                              |
| `record/filters.ts`           | What Drupal answers a filter on each field                                      |
| `record/routes.ts`            | Router lookups, menus, views and the paths in `routes`                          |
| `record/canvas.ts`            | Canvas Headless's routes                                                        |
| `record/requests.ts`          | The oracle's reads                                                              |
| `record/files.ts`             | The public files the content names                                              |
| `record/exclude.ts`           | Taking excluded resources out of an answer                                      |
| `record/cache.ts`             | The cache headers kept with an answer                                           |
| `authoring/sessions.ts`       | Signing accounts in and out                                                     |
| `authoring/flood.ts`          | Stopping the build when flood control has blocked a login                       |
| `authoring/account-access.ts` | Reading the site again as each account in `accountAccess`                       |
| `authoring/canvas-preview.ts` | The token Canvas drafts are read with                                           |
| `authoring/write-scripts.ts`  | Running the write scripts, and deleting what they created                       |
| `authoring/identities.ts`     | The `identities.json` file, and whether the site has the password grant         |
| `authoring/options.ts`        | The options these files take                                                    |

## Recording another route

Record it from `record/routes.ts`, or from a new file in `record/` when a module has several. Call it from `record/index.ts`. Use the `record` function in `record/routes.ts` rather than the client, as it takes excluded resources out and keeps the route's cache headers.

Test it in `packages/build/test/crawl.test.ts`, which runs a whole crawl against a small fake Drupal over HTTP. Then add the route to the fake Drupal in `read-only.test.ts` and to its `FEATURES`. That test runs every reading feature and fails on any request that is not a read. Nothing needs a real site:

```sh
yarn vitest run packages/build
```

`yarn test:coverage` holds the package to a coverage floor of its own, in `vitest.config.ts`.
