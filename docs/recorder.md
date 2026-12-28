# Inside the recorder

`packages/build` records a Drupal site into a dump. This page is for changing that code. [Building a preset](building-a-preset.md) is for running it.

`cli.ts` runs one of two commands. `author` records a preset and writes to its site: `yarn crawl` runs it. `record` only reads a site, and cannot reach the code that does anything else. An import rule keeps every module but those of `author` from importing what signs in, writes or runs drush, and a test in `cli.test.ts` follows each import from `commands/record.ts` to its end.

Requests are sent from one file, `site/client.ts`. A client in read-only mode refuses anything but a GET, a HEAD or the token request before it leaves. Processes are started in `site/drush.ts`, and files are written under `write/`. ESLint refuses each of those anywhere else in the recorder, so there is one place to read for each.

## The modules

The paths are under `packages/build/src`. The rules are in [`eslint.config.js`](../eslint.config.js). A boundary marked review is left to whoever reviews the change.

| Module               | What it owns                                                                    | What it must not do                                                                  | What holds it to that                           |
| -------------------- | ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ | ----------------------------------------------- |
| `cli.ts`             | Which command runs, and the exit code                                           | Send a request, run a process or write a file                                        | The import rules, and the ban on `fetch`        |
| `args.ts`            | The command line and the usage                                                  | Read a file or print                                                                 | Review                                          |
| `exit.ts`            | Each exit code, and which failures have it                                      | Print, or stop the process                                                           | Review                                          |
| `production.ts`      | Whether a host name may be production's, and the delay such a site is read with | Send a request or resolve a name                                                     | Review, and `production.test.ts`                |
| `commands/record.ts` | The `record` command, and the configs it refuses                                | Import `authoring/`, `crawl.ts` or `site/drush.ts`, itself or through another module | `no-restricted-imports`, and `cli.test.ts`      |
|                      |                                                                                 | Send anything but a GET, a HEAD or its token request                                 | `read-only.test.ts`                             |
| `commands/author.ts` | The `author` command: it asks drush its questions and starts the crawl          | Send a request, run a process or write a file                                        | The import rules, and the ban on `fetch`        |
| `commands/shared.ts` | What both commands do with a config, and printing the counts of a run           | The same as `commands/record.ts`                                                     | `no-restricted-imports`, and `cli.test.ts`      |
| `config/`            | The config's schema, its checks, its old keys and its environment references    | Send a request, run a process or write a file                                        | The import rules, and the ban on `fetch`        |
|                      |                                                                                 | Print a value of the config                                                          | Review, and `cli.test.ts`                       |
| `crawl.ts`           | One whole build of `author`: it joins `record/` to `authoring/`                 | Send a request, run a process or write a file                                        | The import rules, and the ban on `fetch`        |
| `site/client.ts`     | Every HTTP request, which ones its mode allows, and renewing the token on a 401 | Run a process or write a file                                                        | `no-restricted-imports`                         |
|                      |                                                                                 | Decide what an answer means                                                          | Review                                          |
| `site/token.ts`      | The build's token, and how one is asked for                                     | Decide when to renew it, or send the request itself                                  | Review, and the ban on `fetch`                  |
| `site/pace.ts`       | The delay between requests, and the waits and tries after a 429 or a 503        | Send a request itself                                                                | The ban on `fetch`                              |
| `site/ledger.ts`     | The count of what was sent, by method and path family                           | Send a request, or keep a query value                                                | The ban on `fetch`, and `client.test.ts`        |
| `site/errors.ts`     | The failures a site causes, and which of them stop a whole build                | Name a query, a header or a body                                                     | Review                                          |
| `site/drush.ts`      | Every process the recorder starts, which is always the site's drush             | Send a request or write a file                                                       | `no-restricted-imports`, and the ban on `fetch` |
| `record/`            | What is read from the site, and the order it is read in                         | Import `authoring/` or `site/drush.ts`                                               | `no-restricted-imports`                         |
|                      |                                                                                 | Send anything but a GET, after the request for its token                             | `read-only.test.ts`                             |
| `authoring/`         | Everything that signs an account in or changes the site's content               | Clear the site's `flood` table                                                       | Review                                          |
| `write/snapshot.ts`  | Every file of the dump and its oracle, held in memory until the recording ends  | Send a request or run a process                                                      | `no-restricted-imports`, and the ban on `fetch` |
|                      |                                                                                 | Decide what is recorded                                                              | Review                                          |
| `write/replace.ts`   | Putting a finished build in the place of the earlier one, and undoing a failure | Decide which files a build has                                                       | Review                                          |
| `accounts.ts`        | The PHP that creates the accounts and consumers, for `site/drush.ts` to run     | Run it                                                                               | `no-restricted-imports`                         |
| `phantom.ts`         | Reading an entity that JSON:API refuses everyone, through drush                 | Run drush itself: it is given a function that does                                   | `no-restricted-imports`                         |
| `negotiation.ts`     | The order the site detects its interface language in                            | Run drush itself: it is given a function that does                                   | `no-restricted-imports`                         |
| `composer.ts`        | The modules and patches the site's composer files name                          | Write to them                                                                        | `no-restricted-imports`                         |

`overlay.ts`, `dump-diff.ts` and `rebuild-summary.ts` work on finished builds and are not part of the recorder. `overlay.ts` may write files, and `rebuild-summary.ts` may also run git and tar. The lint config exempts those two by name.

ESLint also limits the length of a file and of a function, and a function's complexity. The limits were measured from the code and only go down. Split a function that passes one.

## When files are written

Nothing in the output folders changes while a site is read. `write/snapshot.ts` holds the recording in memory. At the end it writes the new files to `<out>.ddm-partial`, then `write/replace.ts` renames them into place and takes away the files of the earlier build. Files that neither build lists stay where they are. If a step fails, the earlier files are put back.

`author` takes the manifest away before it asks the site anything, so a preset whose rebuild stopped does not pass for a finished one. `record` does not, and a run that fails leaves the earlier snapshot as it was.

## Failures

A failure exits with the code of its class, and `exit.ts` is the one place that maps them. A `ConfigError` is a mistake the operator can put right. A `SiteError` is what the site did. When a check decides not to go on, throw a `GuardError`. Anything else counts as a bug, prints its stack and exits with 70.

## Inside `record/` and `authoring/`

| File                          | What it owns                                                                       |
| ----------------------------- | ---------------------------------------------------------------------------------- |
| `record/index.ts`             | The order the parts run in                                                         |
| `record/manifest.ts`          | The manifest, which makes a recording a finished build                             |
| `record/context.ts`           | What the parts share, and the first requests of a build                            |
| `record/reader.ts`            | Whether the build's token reads the index, and whether it read more than a visitor |
| `record/indexes.ts`           | Each language's JSON:API index                                                     |
| `record/collections.ts`       | Every type an index links, and which types are left out                            |
| `record/pages.ts`             | One collection, read to its last page, and the second try of a page that failed    |
| `record/tail.ts`              | The last page of each collection, which `authoring/left-behind.ts` reads again     |
| `record/access.ts`            | What a visitor or an account may read of each type                                 |
| `record/filters.ts`           | What Drupal answers a filter on each field                                         |
| `record/routes.ts`            | Router lookups, menus, views and the paths in `routes`                             |
| `record/canvas.ts`            | Canvas Headless's routes                                                           |
| `record/requests.ts`          | The oracle's reads                                                                 |
| `record/files.ts`             | The public files the content names                                                 |
| `record/exclude.ts`           | Taking excluded resources out of an answer                                         |
| `record/cache.ts`             | The cache headers kept with an answer                                              |
| `authoring/sessions.ts`       | Signing accounts in and out                                                        |
| `authoring/flood.ts`          | Stopping the build when flood control has blocked a login                          |
| `authoring/account-access.ts` | Reading the site again as each account in `accountAccess`                          |
| `authoring/canvas-preview.ts` | The token Canvas drafts are read with                                              |
| `authoring/write-scripts.ts`  | Running the write scripts, and deleting what they created                          |
| `authoring/left-behind.ts`    | Naming the types that the write scripts left with more or fewer resources          |
| `authoring/identities.ts`     | The `identities.json` file, and whether the site has the password grant            |
| `authoring/options.ts`        | The options these files take                                                       |

## Recording another route

Record it from `record/routes.ts`, or from a new file in `record/` when a module has several. Call it from `record/index.ts`. Use the `record` function in `record/routes.ts` rather than the client, as it takes excluded resources out and keeps the route's cache headers.

Test it in `packages/build/test/crawl.test.ts`, which runs a whole crawl against a small fake Drupal over HTTP. Then add the route to the fake Drupal in `read-only.test.ts` and to its `FEATURES`. That test runs every reading feature and fails on any request that is not a read. Nothing needs a real site:

```sh
yarn vitest run packages/build
```

`yarn test:coverage` holds the package to a coverage floor of its own, in `vitest.config.ts`.
