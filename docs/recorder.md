# Inside the recorder

`packages/snapshot` records a Drupal site into a snapshot, which the code calls a dump. This page is for changing that code. To run it, read [Recording your own site](snapshot-guide.md) or [Recording a preset](preset-guide.md).

It is published as `decoupled-drupal-mock-snapshot`, compiled to `dist/`. In this repository `yarn crawl` and `yarn dump:diff` run it from its source, with no build of it first. The code reads `schema.json` by its place in the package. Keep such a file at the root and name it in `files` of `package.json`, as `package.test.ts` checks.

`cli.ts` runs one of nine commands. `init` asks an operator about a site and writes the config that `record` reads. `author` records a preset and writes to its site: `yarn crawl` runs it. `setup` creates the client that `record` reads as an administrator with, and `teardown` removes it. `record` only reads a site, and cannot reach the code that does anything else. `check`, `diff`, `verify` and `pack` work from the files of a snapshot and send the site nothing. An import rule keeps every module but those of `author`, `setup` and `teardown` from importing what signs in, writes or runs drush, and a test in `cli.test.ts` follows each import from `commands/record.ts` to its end.

Requests are sent from one file, `site/client.ts`. A client in read-only mode refuses anything but a GET, a HEAD or the token request before it leaves. It also refuses a request to another host, apart from the one for its token. Processes are started in `site/drush.ts`, and files are written under `write/`. ESLint refuses each of those anywhere else in the recorder, so there is one place to read for each.

Reading as an administrator still leaves two marks on the site. Drupal updates the last access time of the account that the token is for, as it does for anyone who signs in. Simple OAuth stores the token that it gives. Both are writes that Drupal makes on its own, and the recorder can't avoid them. A visitor's recording has neither.

## The modules

The paths are under `packages/snapshot/src`. The rules are in [`eslint.config.js`](../eslint.config.js). A boundary marked review is left to whoever reviews the change.

| Module                     | What it owns                                                                                | What it must not do                                                                  | What holds it to that                                     |
| -------------------------- | ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ | --------------------------------------------------------- |
| `cli.ts`                   | Which command runs, and the exit code                                                       | Send a request, run a process or write a file                                        | The import rules, and the ban on `fetch`                  |
| `args.ts`                  | The command line and the usage                                                              | Read a file or print                                                                 | Review                                                    |
| `exit.ts`                  | Each exit code, and which failures have it                                                  | Print, or stop the process                                                           | Review                                                    |
| `preferred-language.ts`    | The command that takes the preferred language off an account                                | Run it                                                                               | Review                                                    |
| `ai-use.ts`                | What the project says of how it is built with AI, in one place                              | Print                                                                                | `scripts/ai-use.test.mjs`                                 |
| `own-network.ts`           | Whether a host is on somebody's own machine or network, by its name                         | Import anything, or resolve a name                                                   | Review, and `production.test.ts`                          |
| `production.ts`            | Whether a host name may be production's, and how politely such a site is read               | Send a request or resolve a name                                                     | Review, and `production.test.ts`                          |
| `commands/init.ts`         | The `init` command: the order of the steps, and handing over to `record`                    | What `commands/record.ts` must not do, and run `setup`                               | `no-restricted-imports`, `cli.test.ts` and `init.test.ts` |
| `wizard/`                  | The questions of `init`, what a site tells of itself, and the test of an access             | Write a file, or print a secret                                                      | The import rules, and `init.test.ts`                      |
| `write/config.ts`          | The config that `init` writes, and the names in `.env.example`                              | Write the value of a variable                                                        | `init.test.ts`                                            |
| `commands/record.ts`       | The `record` command, and the configs it refuses                                            | Import `authoring/`, `crawl.ts` or `site/drush.ts`, itself or through another module | `no-restricted-imports`, and `cli.test.ts`                |
|                            |                                                                                             | Send anything but a GET, a HEAD or its token request                                 | `read-only.test.ts`                                       |
| `commands/check.ts`        | The `check` command: which files of a snapshot are looked at, and the counts it prints      | Send a request, write a file or print a value it finds                               | The import rules, and `check.test.ts`                     |
| `commands/diff.ts`         | The `diff` command                                                                          | Send a request or write a file                                                       | The import rules, and `cli.test.ts`                       |
| `commands/verify.ts`       | The `verify` command, and loading the snapshot in the mock                                  | Send a request, write a file or print a value of a body                              | The import rules, `cli.test.ts` and `verify.test.ts`      |
| `commands/pack.ts`         | The `pack` command: its options, and the snapshots and registries it refuses                | Send a request, publish, or write outside `write/package.ts`                         | The import rules, `cli.test.ts` and `pack.test.ts`        |
| `pack/`                    | The files of a package, from the snapshot and from the template, and the engine it asks for | Follow a link, or take a file that no manifest lists but the report                  | `pack.test.ts`                                            |
| `write/package.ts`         | The folder of a package, which must be new or empty                                         | Decide what a package has                                                            | `pack.test.ts` and `partial.test.ts`                      |
| `compare/`                 | What `diff` and `verify` find, and opening a finished snapshot                              | Send a request or write a file                                                       | The import rules, and `cli.test.ts`                       |
| `commands/author.ts`       | The `author` command: it asks drush its questions and starts the crawl                      | Send a request, run a process or write a file                                        | The import rules, and the ban on `fetch`                  |
| `commands/setup.ts`        | The `setup` command, and what `--print` writes                                              | Send a request, run a process or write a file                                        | The import rules, and the ban on `fetch`                  |
|                            |                                                                                             | Print the secret but once, or put one in the script                                  | `setup.test.ts`                                           |
| `commands/teardown.ts`     | The `teardown` command                                                                      | The same as `commands/setup.ts`                                                      | The import rules, and the ban on `fetch`                  |
| `commands/setup-shared.ts` | What those two take from a config, and the sites they refuse                                | The same as `commands/setup.ts`                                                      | The import rules, and the ban on `fetch`                  |
| `commands/politeness.ts`   | The politeness of `record` where the config says nothing, and the lines that explain it     | Send a request or print                                                              | Review                                                    |
| `commands/progress.ts`     | Printing the lines of a command, and how far a recording is                                 | Print a path, a name or a value of the site                                          | `progress.test.ts`                                        |
| `commands/shared.ts`       | What `record` and `author` do with a config, and printing the counts of a run               | The same as `commands/record.ts`                                                     | `no-restricted-imports`, and `cli.test.ts`                |
| `config/`                  | The config's schema, its checks, its old keys and its environment references                | Send a request, run a process or write a file                                        | The import rules, and the ban on `fetch`                  |
|                            |                                                                                             | Print a value of the config                                                          | Review, and `cli.test.ts`                                 |
| `crawl.ts`                 | One whole build of `author`: it joins `record/` to `authoring/`                             | Send a request, run a process or write a file                                        | The import rules, and the ban on `fetch`                  |
| `site/client.ts`           | Every HTTP request, what it cost, and renewing the token on a 401                           | Run a process or write a file                                                        | `no-restricted-imports`                                   |
|                            |                                                                                             | Decide what an answer means                                                          | Review                                                    |
| `site/gate.ts`             | Which requests may leave, following redirects, and answering a repeat from this run         | Send the request itself                                                              | The ban on `fetch`, and `polite-client.test.ts`           |
| `site/bounds.ts`           | Which URLs are on the site, and which of those the config skips                             | Send a request                                                                       | The ban on `fetch`                                        |
| `site/rules.ts`            | The cap on requests, and the signs of trouble a run stops at                                | Send a request or wait                                                               | The ban on `fetch`                                        |
| `site/meter.ts`            | The times, sizes and waits of a run, as lines to print                                      | Keep a query value or an answer                                                      | Review                                                    |
| `site/answers.ts`          | An answer held whole, and what tells one GET from another                                   | Decide which answers are held                                                        | Review                                                    |
| `site/token.ts`            | The build's token, and how one is asked for                                                 | Decide when to renew it, or send the request itself                                  | Review, and the ban on `fetch`                            |
| `site/pace.ts`             | The delay between requests, and the waits and tries after a 429 or a 503                    | Send a request itself                                                                | The ban on `fetch`                                        |
| `site/deadline.ts`         | The time a request gets until its answer is read whole                                      | Send a request                                                                       | The ban on `fetch`                                        |
| `site/ledger.ts`           | The count of what was sent, by method and path family                                       | Send a request, or keep a query value                                                | The ban on `fetch`, and `client.test.ts`                  |
| `site/errors.ts`           | The failures a site causes, and which of them stop a whole build                            | Name a query, a header or a body                                                     | Review                                                    |
| `site/drush.ts`            | Every process the recorder starts, which is always the site's drush                         | Send a request or write a file                                                       | `no-restricted-imports`, and the ban on `fetch`           |
| `record/`                  | What is read from the site, and the order it is read in                                     | Import `authoring/` or `site/drush.ts`                                               | `no-restricted-imports`                                   |
|                            |                                                                                             | Send anything but a GET, after the request for its token                             | `read-only.test.ts`                                       |
| `authoring/`               | Everything that signs an account in or changes the site's content                           | Clear the site's `flood` table                                                       | Review                                                    |
| `write/snapshot.ts`        | Every file of the dump and its oracle, held in memory until the recording ends              | Send a request or run a process                                                      | `no-restricted-imports`, and the ban on `fetch`           |
|                            |                                                                                             | Decide what is recorded                                                              | Review                                                    |
| `write/partial.ts`         | Where new files wait, and undoing what a killed process left half done                      | Decide which files a build has                                                       | Review                                                    |
| `write/replace.ts`         | Putting a finished build in the place of the earlier one, and undoing a failure             | Decide which files a build has                                                       | Review                                                    |
| `sanitize/`                | What a snapshot keeps of each type and field, and what replaces the rest                    | Send a request, or read or write a file                                              | `no-restricted-imports`, and the ban on `fetch`           |
|                            |                                                                                             | Use the clock or a random number                                                     | `no-restricted-properties`, and review                    |
| `stable-keys.ts`           | The attributes that name an entity across installs of a site                                | Read a resource                                                                      | Review                                                    |
| `accounts.ts`              | The PHP that creates the accounts and consumers, for `site/drush.ts` to run                 | Run it                                                                               | `no-restricted-imports`                                   |
| `read-client.ts`           | The PHP that creates and removes the client of `setup`                                      | Run it, or delete what `setup` did not create                                        | `no-restricted-imports`, and `setup.test.ts`              |
| `phantom.ts`               | Reading an entity that JSON:API refuses everyone, through drush                             | Run drush itself: it is given a function that does                                   | `no-restricted-imports`                                   |
| `negotiation.ts`           | The order the site detects its interface language in                                        | Run drush itself: it is given a function that does                                   | `no-restricted-imports`                                   |
| `index-links.ts`           | Which links of a JSON:API index lead to a resource type                                     | Read or write anything                                                               | Review                                                    |
| `public-path.ts`           | Where Drupal has its public files                                                           | Hold anything else                                                                   | Review                                                    |
| `composer.ts`              | The modules and patches the site's composer files name                                      | Write to them                                                                        | `no-restricted-imports`                                   |

`overlay.ts`, `rebuild-summary.ts` and `preset-files.ts` are not part of the recorder, nor of the published package. The first two work on finished builds, and the third writes the package files of the presets. All three may write files, and `rebuild-summary.ts` may also run git and tar. The lint config exempts each by name. `rebuild-summary.ts` prints what `diff` does, for each preset that a change rebuilt.

ESLint also limits the length of a file and of a function, and a function's complexity. The limits were measured from the code and only go down. Split a function that passes one.

## When files are written

Nothing in the output folders changes while a site is read. `write/snapshot.ts` holds the recording in memory. At the end it writes the new files to `<out>.ddm-partial`, then `write/replace.ts` renames them into place and takes away the files of the earlier build. Files that neither build lists stay where they are. If a step fails, the earlier files are put back.

A file can only be renamed on its own disk. Where an output folder is a mount, or a link to another disk, the new files go to `.ddm-partial` inside it. Both places are tried before the site is read. A process that is killed may leave either folder behind, with the earlier files in its `old`. The next run into that folder puts them back first and then removes it.

`pack` puts a package in place the same way, from a folder that ends in `.ddm-pack-` and an identifier of its own. The `package.json` goes last. A process that is killed can leave that folder behind, and nothing in it is needed. The next `pack` doesn't remove it.

`author` takes the manifest away before it asks the site anything, so a preset whose rebuild stopped does not pass for a finished one. `record` does not, and a run that fails leaves the earlier snapshot as it was.

## The client `setup` creates

`setup` runs one PHP script on the site through drush. The script checks everything first, then saves two things:

- **A scope** that grants one role, for the client credentials grant only. The role is `administrator` unless `--role` names another.
- **A confidential consumer** with that grant and that scope, which acts as the account that `--user` names. That one has to have the role. Simple OAuth reads as an administrator only when the scope and the account both have the role.

`setup` stops without `--user`, and so does `setup --print`. The first account with the role is usually user 1, whom Drupal lets do anything by default, so the command doesn't pick one. It takes user 1 when that is the one named, and prints a warning. `teardown` doesn't take an account, as it finds the client by its UUID.

The script refuses an account with a preferred language when the site has several languages and detects one by the account, for any type of language. Drupal gives a new account the site's default as its preferred language, and the form for an account has no choice for none. So the message has a drush command that takes it off, and `record` prints the same one when it is answered in another language.

`setup` doesn't create or change a role, an account or a key pair. The names of the two come from `access` in the config, or are `snapshot` when that has none. The secret is made on the site, so it is in no script and on no command line. `setup` prints it once.

Both have a UUID made from their name. That is how `teardown` knows them. It deletes nothing else, and leaves a consumer or a scope of the same name that has another UUID. It refuses when another consumer uses the scope. Simple OAuth deletes the client's tokens with the consumer.

A second `setup` changes nothing. It refuses when what it made has changed since, or when it is given another role or account. Run `teardown` first then.

Both commands refuse a site that may be production, and no option allows it. `setup --print` writes the script for an operator to read and run on the site's host. It runs nothing, and says what to delete by hand afterwards.

Drush is given the address in the config as `--uri`, as it would otherwise take the default site of a multisite. The script then refuses, before it reads or writes anything, unless Drupal chose that site by its full name:

- Drush has to have taken the host of the address.
- The host has to fit the site's `trusted_host_patterns`, where it has any.
- The site's folder has to have the host as its name, or be mapped to it in `sites/sites.php`. A port and a path count too. Only `sites/default` can go without, when no other folder has a `settings.php`.

This cannot tell two copies of one codebase apart. With one site, `--site-dir` decides which copy is changed.

The PHP is not run by the tests here. After a change to it, run both commands on a throwaway site and compare its database before and after.

## Credentials

`config/values.ts` refuses an `http://` address that a credential would be sent to, before any request. That goes for a client secret and a token, and for the accounts in `identities`. A loopback or private address may have one, and so may a development name or a name of one label. `"allowHttpCredentials": true` in the config allows any other. The reads of a visitor are not refused, as no credential goes with them.

## Progress

`record` prints how far it is on standard error, so standard output has the same lines as without it. It names languages, types and families of requests with their counts, and never a path or a value.

On a terminal that is one line, which is written over and taken away before any other line:

```text
en router lookups: 40 of 142, 102 to go
```

Without a terminal, with `CI` set or with a `TERM` of `dumb`, a type or a family gets one line once it is done:

```text
en node--article: 70 resources
en router lookups: 142 of 142
```

A new loop over requests goes through `counted` in `record/progress.ts`, with a name for its family. `author` and `--plan` print none of this.

## Politeness

The keys are under `politeness` in the config, and `schema.json` describes each. `record` applies the strict ones by itself to a site that may be production, at either level. `author` applies one only when the config sets it. It repeats requests as before, and it leaves redirects to Node's `fetch`. Only the first step of one is counted there, and only that step is held against `maxRequests` and `skipPaths`.

`production.ts` goes by the host name alone. A site is not taken for production on a loopback or private address, below `localhost`, `.test`, `.local` or `.ddev.site`, or with a label such as `staging` in front of its registered domain. Under a country's domain that label has to stand before the last three, as `staging.example.de` can't be told from a site registered below `example.de`.

- **Cap:** a run that meets `maxRequests` stops before the next request, writes nothing and exits with 4. It is no success, as whatever runs after it would find no snapshot.
- **Stops:** the first 503 ends the run with exit code 2, and so do five slow answers in a row. A 429 is waited for as the site asks.
- **Timeout:** a request gets `timeoutMs` until its answer is read whole, a minute by default and in both commands. One that runs out of it is a failure, as no answer is.
- **Redirects:** in `record` the client follows one on the site itself, and paces and counts each step. One to another host is not followed. A route records it as its answer, with its `location`. A type or a file with one is left out, and an index with one stops the run.
- **Skipped paths:** a request below a path in `skipPaths` is never sent, and in `record` neither is one that is redirected there. It gets the status `SKIPPED`, which a new caller has to take for not recorded.
- **Repeats:** with `askOnce`, a repeated GET gets the answer this run already has. The client keeps those in memory, apart from the public files. A URL is still asked for twice when an administrator and a visitor both read it.

### Broken routes and a site in trouble

A sound site can answer 500 several times in a row. Some modules' collections always do. So does a filter on some fields, which the recorder tries on every type. These look the same as a failing server, one answer at a time.

So after three failures in a row the client asks again for something the site had answered before. It takes a visitor's GET that no cache may keep, which is `/session/token` on most sites. When that fails too the site is in trouble, and the run stops. When it answers, the failures belong to their routes and the run goes on. The run also stops at twelve failures in a row, whatever the check says, for a site that only manages its smallest answers. `stopAfterErrors` sets the three, and the twelve is four times that. A filter or a sort that the recorder only tries is not counted towards the twelve, as a sound site may fail at every one of a type. Three of those in a row still have the site checked.

The check is the one URL `askOnce` lets the client repeat.

A collection whose first page answers a 5xx is left out by `record`, and named by type at the end. So is one whose first page does not come within `timeoutMs`, which is asked for once, as each try takes that long. Both count towards the stops above. In `author` it still stops the build, and the preset names the type in `skipTypes`.

Both print the reason that the site gives, from the first error of its answer. It is one line, cut at 200 characters, without mail addresses, paths and SQL. A sanitized recording takes out the names it replaces as well, so it prints the reason at the end, once it knows them:

```text
  thing--thing: 500 in en. The site says: Cannot query thing entities.
```

Drupal Canvas refuses any query of `staged_config_update` and `staged_language_config_override`, so they answer 500 on every site that has them. Both commands skip these, whatever `skipTypes` has, and print a line for each. The mock answers them with an empty list.

Once the rest of a language's types are read, `record` asks for a collection that failed once more, as a visitor and without a query. When that answers a 5xx too, it is recorded like any other route, as `GET /jsonapi/<type>/<bundle>`. A 503 and an answer that does not come in time are not. Neither is a collection that the administrator could read. A 5xx here has the site checked, and does not count towards the twelve.

## Failures

A failure exits with the code of its class, and `exit.ts` is the one place that maps them. A `ConfigError` is a mistake the operator can put right. A `SiteError` is what the site did. A `StrictError` is what a check found when `--strict` was given. When a guard decides not to go on, throw a `GuardError`. The client's own refusals exit as one does, a run that met its cap among them. Anything else counts as a bug, prints its stack and exits with 70.

## Inside `record/` and `authoring/`

| File                           | What it owns                                                                         |
| ------------------------------ | ------------------------------------------------------------------------------------ |
| `record/index.ts`              | The order the parts run in                                                           |
| `record/manifest.ts`           | The manifest, and how it says the snapshot was made                                  |
| `record/context.ts`            | What the parts share, and the first requests of a build                              |
| `record/reader.ts`             | Whether the build's token reads the index, and whether it read more than a visitor   |
| `record/indexes.ts`            | Each language's JSON:API index, and whether one can be recorded from                 |
| `record/languages.ts`          | The languages of the site, where the config does not name them                       |
| `record/collections.ts`        | Every type an index links, and which types are left out                              |
| `record/pages.ts`              | One collection, read to its last page, and the second try of a page that failed      |
| `record/tail.ts`               | The last page of each collection, which `authoring/left-behind.ts` reads again       |
| `record/access.ts`             | What a visitor or an account may read of each type                                   |
| `record/reader-links.ts`       | The links of a resource that a visitor gets, in an administrator's copy of it        |
| `record/omissions.ts`          | What Drupal says it omits, which resource that is, and that `jsonapi.debug` is on    |
| `record/phantoms.ts`           | What Drupal refuses the administrator, and the copy of a reader that gets it         |
| `record/places.ts`             | The place in a list of what Drupal refuses the administrator                         |
| `record/phantom-values.ts`     | The values of what Drupal omits, from the filters that matched it                    |
| `record/gaps.ts`               | Where a list has places that the reader gets nothing for, when Drupal names none     |
| `record/order.ts`              | The order of a type of configuration, as the site gives it to a visitor              |
| `record/limits.ts`             | Reading a type as far as its limit, as the build and as a visitor                    |
| `record/past-limits.ts`        | Which answers and paths lead to a resource past a limit                              |
| `record/progress.ts`           | Telling how far a recording is, in type names and counts                             |
| `record/filters.ts`            | What Drupal answers a filter on each field                                           |
| `record/hidden-fields.ts`      | What Drupal answers a filter or a sort by a field the reader cannot see              |
| `record/failing-probes.ts`     | Which filters need not be tried, as the site failed at one like them                 |
| `record/base-fields.ts`        | The base fields core gives each content entity type                                  |
| `record/routes.ts`             | Router lookups, menus, views and the paths in `routes`                               |
| `record/unpublished-report.ts` | What the report has of unpublished content                                           |
| `record/unpublished.ts`        | What is unpublished in each language, the rules for who reads it, and its answers    |
| `record/canvas.ts`             | Canvas Headless's routes                                                             |
| `record/requests.ts`           | The oracle's reads                                                                   |
| `record/files.ts`              | The public files of a preset                                                         |
| `record/public-files.ts`       | The public files of `record`: where the site serves them, and what is kept of each   |
| `record/exclude.ts`            | Taking excluded resources out of an answer                                           |
| `record/skip-types.ts`         | Which paths lead to a type that is left out, and taking such a type out of an answer |
| `record/sanitize.ts`           | Deciding what is dropped, before a route is asked for                                |
| `record/users.ts`              | Reading the accounts that are kept, each by its id                                   |
| `record/clean.ts`              | Applying `sanitize/` to everything the snapshot holds                                |
| `record/name-files.ts`         | Giving the public files their other names in all of it                               |
| `record/report.ts`             | Gathering the report of a sanitized snapshot                                         |
| `record/plan.ts`               | What `--plan` prints                                                                 |
| `record/cache.ts`              | The cache headers kept with an answer                                                |
| `authoring/sessions.ts`        | Signing accounts in and out                                                          |
| `authoring/flood.ts`           | Stopping the build when flood control has blocked a login                            |
| `authoring/account-access.ts`  | Reading the site again as each account in `accountAccess`                            |
| `authoring/canvas-preview.ts`  | The token Canvas drafts are read with                                                |
| `authoring/write-scripts.ts`   | Running the write scripts, and deleting what they created                            |
| `authoring/left-behind.ts`     | Naming the types that the write scripts left with more or fewer resources            |
| `authoring/identities.ts`      | The `identities.json` file, and whether the site has the password grant              |
| `authoring/options.ts`         | The options these files take                                                         |

## The links of the index that are no type

A module can add a link to `/jsonapi` that leads to no resource type, as JSON:API Hypermedia lets it. `splitLinks` in `index-links.ts` tells the two apart, for `record`, `author`, the plan, `init` and `diff`.

The name says nothing. Commerce API has a type `currency`, and JSON:API Menu Items can name a link `menu_items--main`. The relation and the address of a link do.

- Drupal gives the link of a type its own name for a relation, and leaves a relation out of the answer when it is the name of the link. So a link that has another one in `meta.linkParams.rel` is no type's.
- A link that leads out of `/jsonapi` is no type's either.

Neither kind is followed. The plan and the log name each as `not a type, not read`. A link that passes both can still be a module's, such as Commerce API's `current-store`. That shows once it is read: it answers no list, or a list of resources that all have other types. It is then recorded as a route, and the log says so. The plan counts it as a type, as it reads the index alone.

## Optional keys of a config

`record` learns some of the config from the site. This is enough for a site whose Composer directory is at hand:

```json
{
  "name": "my-site",
  "site": "https://staging.example.org",
  "out": "build/my-site",
  "composerDir": "../my-site"
}
```

- **`defaultLanguage`:** the `content-language` header of a visitor's answer at a path without a prefix. When `languages` names one language, that is the default.
- **`languages`:** the resources of `configurable_language--configurable_language`, without the two locked ones. A 404 there means one language without a prefix, as the language module is off.
- **Prefixes:** the default language has the prefix that the site links it under. Another one has its langcode, once the index below that prefix answers in the language. A site with other prefixes stops the run, and the config has to name them.
- **`drupal.profile`:** no visitor can read it, so the manifest says `unknown`. The mock does nothing with it.

When the reader may not list the languages, the default one is recorded alone and the run says so. The version of core and the modules cannot be read by a visitor either. A config with neither those nor `composerDir` stops the run before a request is sent.

`author` needs all of these keys. `AUTHOR_NEEDS` in `config/index.ts` has them, as `schema.json` is for both commands.

## The links of a resource

A module can make the links of a resource depend on who asks. JSON:API Hypermedia lets one add links, and leaves out the ones that its access check refuses the reader. An administrator can then get an `edit-form` that a visitor does not. The snapshot has one copy of a resource for every reader, so `record` gives an administrator's copy the links of a visitor's:

- A resource that a visitor can read has the links that the visitor got. That goes for the ones on its relationships too. The address of `self` stays the administrator's, as it names the revision that the copy holds.
- A resource that a visitor cannot read keeps the links that core gives every reader, by their addresses alone. Those are `self` and the ones to other revisions, `working-copy` and `latest-version`. Its relationships keep `self` and `related`.

The links that only the administrator got are dropped, and links per role are not recorded. An account that signs in to the mock gets the visitor's links, and can miss some that the site gives it. The report has the number of resources that lost a link, with the names of the links by type.

This takes no request, as the visitor's read of each type has the links already. A recorded route, a line of the requests file and the index are answers to a visitor, so nothing is changed there. A preset keeps the administrator's links.

## Who reads unpublished content

`record` leaves unpublished content out unless `sanitize.unpublished` or the action `keep` on its type keeps it. `access/<langcode>.json.gz` has the rules under `unpublished` for each type that keeps an unpublished copy in any language:

```json
{
  "node--article": {
    "unpublished": {
      "read": [{ "permissions": ["bypass node access"] }],
      "listed": [{ "permissions": ["bypass node access"] }]
    }
  }
}
```

`sanitize/unpublished.ts` has the table they come from. `test/unpublished-probe` has the answers of Drupal that a test holds it against. Change the table only with a new probe. The report also names the permissions of the roles that no rule uses, by `soundsUnpublished` in the same module.

A part of unpublished content, such as a paragraph of a draft, has no rule. Its type has the visitor's access as it was read, so a visitor is refused and an account that signs in is not.

The list of a second language has the default language's copy of a resource that isn't translated. So what is counted by language goes by the `langcode` of the copy, and not by the list it is in.

The recorded routes also have the answers for it:

- **`GET /router/translate-path?path=…#administrator`** is the router's answer to the build's token, for each path of an unpublished resource. The visitor's answer is under the same key without the marker.
- **`GET /jsonapi/<type>/<bundle>/<id>#visitor`** is how the site refuses a visitor, for one resource of each type. It has a marker as it is no answer for an account that signs in.

A preset has neither, and no rules. `author` names the types that have unpublished content at the end of a build.

## What Drupal names and does not give

With `jsonapi.debug` on, a list names the resources that it omits. `access/<langcode>.json.gz` has their ids under two keys of the type:

- `omitted` has the ones that take a place in a visitor's page.
- `phantom` has the ones that the build's own reader could not read either. Each also has a place among the resources of its type. The mock answers 403 for it, unless the reader's own access has it in `visible`.

Some modules refuse an administrator what they give a visitor, such as a block that is only shown to visitors. The snapshot has the visitor's own copy of such a phantom, with its links and relationships, and its id is in the visitor's `visible`. For a preset with `accountAccess`, one that no visitor reads has the copy of the first account that does. `record/phantoms.ts` sees to both.

Drupal cuts a list into pages by all of its places, those of phantoms too. So where they are decides how many resources a page of the mock has. `record/places.ts` puts each at its place. One that a visitor gets has the place it has in the visitor's list. For a preset, the list of an account in `accountAccess` counts where a visitor gets nothing. One that nobody gets goes by its machine name, among the resources of the page that Drupal named it on. Without a name it goes to the end of that page.

On an Open Social site this gave the pages of blocks the same resources in the same order as the site's. A name is a guess where the site lists a type in another order, such as by weight. Then the log says how many of the type have a place that is a guess. Drupal's page is not known for a type whose order was changed to the visitor's, nor for one that is read by id.

One that nobody reads is without data. `author` asks the site itself for the attributes of configuration, through drush. A phantom without data has the values that a recorded request filtered by when Drupal named it in the answer. They are on its row as `attributes`, so the mock names it for the same filter. `record/phantom-values.ts` learns them from the requests file and from `routes`. It takes an `=` in the root group or in groups of AND, and nothing from an answer with `include`, as that also names what a relationship leads to. A learned value is sanitized like any other. One that a rule or the sweep replaces is taken back, as its request is left out too.

A recording without a token has a visitor as its own reader, so there `phantom` can have a resource that an administrator reads. A preset recorded without a token has neither key.

## The gaps Drupal does not name

With `jsonapi.debug` off, a list doesn't say what it omits. Drupal still cuts a list of content into pages first, when it has no filter and the default order. Then it leaves out what the reader may not see, so a page of 50 can hold 49 resources. This is in `EntityResource::getCollection()` of Drupal 11.5.1, which also asks for one resource more than the page to know whether there is a next one.

`record/gaps.ts` finds where such a page has its gaps. It asks for the start of the page with `page[offset]` and `page[limit]`, and halves the part that is short until each gap is placed. `access/<langcode>.json.gz` then has them for the type:

```json
{ "node--page": { "gaps": { "": 1, "<uuid>": 2 } } }
```

Each count is of the places directly after the resource with that UUID, and an empty key stands for the start of the list. When a resource is left out of the snapshot, the gaps after it go to the one before.

- **Which lists:** those of a site that has not named an omission so far. A type with `omitted` or `phantom` has no `gaps`, and neither has configuration, which Drupal leaves out before it cuts the pages.
- **Short last pages:** they prove nothing, so one request tells whether anything comes after their last resource. A release that always names its omissions is not asked.
- **Cost:** up to six requests for a gap, and up to seven for the end of a last page that has one. They count towards `maxRequests` and wait like any other.
- **Limit:** 200 requests for a type in one language. A type that needs more gets no `gaps`, and neither does one whose list changes meanwhile. The log and the report name it.

Drupal cuts one more list in the same way: the one sorted by the type's own numeric id alone, such as `sort=drupal_internal__nid`. A resource can have another place in it. On the Umami site a node that was unpublished with a new revision went to the end of the default list, and kept its place by id. So a type with gaps has a second map, `gapsById`:

```json
{ "node--page": { "gaps": { "<uuid>": 2 }, "gapsById": { "": 1, "<uuid>": 1 } } }
```

Its keys are the resource with the next lower id, and an empty key for the places below the lowest one. It is of the rising order. The falling one has the same places backwards.

- **Which id:** the one attribute that starts with `drupal_internal__` and has a number on every resource of the type, apart from the id of a revision (`drupal_internal__vid` or `drupal_internal__revision_id`). Where there is none or more than one, or Drupal refuses the sort with a 400 or 403, the type has `gaps` alone. The log and the report say so.
- **No resource in the snapshot:** all the places are at the start, whatever the order. The type has the same count under the empty key of both maps, and no request is sent for the second one.
- **Cost:** the whole list once more in pages of 50, then as many requests for a gap as above. A type without gaps in the default order has none by id, so it is not asked.
- **Limit:** 200 requests of its own, besides the pages. When the search fails or needs more, the type gets neither map.

A list with one resource that nobody sees answers as an empty one does, so nothing is written for it.

At the administrator level these are the places that the administrator gets nothing for.

The mock does not read either map yet, so its pages still leave these places out.

## The order of query parameters

Every URL that the recorder builds has its query parameters in one order: `sort`, `page[offset]`, `page[limit]`, `filter`. A `next` link of Drupal has the offset before the limit too. It keeps the other parameters, and the place of `page` among them, as the request had them. This is in `EntityResource::getPagerQueries()`.

The cache of `dynamic_page_cache` in Drupal sorts the parameters before it looks an answer up, so it can give a request the links of an earlier one with another order. With one order, two recordings of a site do not differ by that. A new request of the recorder has to keep to it, and `test/parameter-order.test.ts` checks the ones a recording sends.

A path in `routes` or in the `requests` file is sent as it is written. When it has the parameters of one of the recorder's own requests in another order, either can still get the links of the other.

## The order of configuration

Drupal can list the same configuration in two orders. A recording of the Umami site had its menus and formats in another order than the requests that came after it. `CachedStorage::readMultiple()` of Drupal 11.5.1 explains it: configuration found in the cache comes first, and what has to be loaded comes after. That is read from core's code and was not traced on the site.

A visitor and an administrator can also get different orders every time. An Open Social site gives an administrator the group roles in the order of their ids, and a visitor in the order of their weights. The snapshot has one order for every reader, and `record/order.ts` takes the visitor's. What a visitor does not get keeps the place it had in the administrator's list. The log names each type whose two orders differ.

For `record` it also compares the first page of such a list with the answer to `page[offset]=0`, which is asked of every type anyway. Where a visitor cannot read the whole list, it reads the list again as the administrator too. When the orders differ it reads on, up to two whole lists more, until two reads in a row agree. The snapshot has the last order. When no two agree, the log says so.

Each read has a page size of its own, so neither Drupal's page cache nor `askOnce` answers it from an earlier one. A type that the site always lists in the same order costs a visitor's recording nothing. `author` doesn't read a list again, and goes by the first one of each reader.

A type that refuses `page[offset]` is read in the order of its ids once it has more than one page. Its first page was read in the site's order and keeps it. The resources after it are put in the order of the names. An entity type can have another order than that, so the log says so.

Content keeps the administrator's order, as its [gaps](#the-gaps-drupal-does-not-name) are counted in that. The log names a type of content that a visitor gets in another order.

## Limits on a type

`limits` of the config sets [how much of a type is read](sanitization.md#limits-on-a-type). `record/limits.ts` reads such a type, and `author` takes no notice of the key.

- **Order:** `newest` asks for `sort=-created,id`. The UUID tells two resources of one time apart, so both readers get one order. Any answer but a list makes the type fall back to `first`. So does an empty list, when the site's own order has resources. When only a visitor is refused the sort or gets that empty list, both readers read by `first`. To tell, a visitor who gets an empty list is asked for one page in the site's own order.
- **Pages:** 50 resources at a time, as for any type. No page after the one that has the last kept resource is asked for.
- **Where a visitor's list ends:** at the page on which each kept resource was seen, or at one that ends past them. The recorder goes no further than the administrator's list did. Without a sort, Drupal promises no order. So under `first` a visitor asks by its id for each kept resource that the list did not have. A failure of the site is tried again there, and one that stays stops the recording.
- **A type that is no larger than its limit:** it counts as one without a limit. Under `newest` its list is read once more, in the site's own order that the mock keeps. A site can get more content in between. The type then counts as limited if it has more than its limit, and it keeps what the sorted list had, if that had any.
- **Order in the mock:** resources that were read newest first are put in the order that the site lists them in. The answer to `page[offset]=0`, which `record` asks of every type anyway, has the start of that. The ones that are not on it go by their internal id, falling or rising as that page does.

The places of what a reader may not see belong to the whole list. So a limited type has no `gaps`, `gapsById` or `phantom`, and `omitted` names kept resources alone. `record/order.ts` does not read one again either.

`record/past-limits.ts` decides which answers go. That is any that holds a resource past a limit, or is about one. Each language is limited by itself. Below a collection, the mock looks for a resource in the language of the path and then in the default one, so a request goes by those two. For recorded requests it is also a list of a limited type that has a next page, an offset or a count. The same holds for a filter or a sort that reads such a type through a relationship. An unsorted list goes when its resources are in another order than the snapshot's. The router is not asked for the path of an alias whose content was not read.

A reference to a resource past a limit stays as it is.

## Views with a query

The mock answers a view from its recording, and a query only from a recording of that query. `record` asks for each display of each view without one. Where the answer links a next page, it follows the links for ten pages more at most, and the log says when a view has others. `author` records the first page alone.

A client's own queries go in `routes`, each with the language prefix that the client uses:

```json
{
  "routes": [
    "/jsonapi/views/news/page_1?page=11",
    "/jsonapi/views/news/page_1?views-argument[0]=7",
    "/jsonapi/views/news/page_1?views-sort[sort_by]=title&include=uid"
  ]
}
```

The mock compares the parameters in any order, encoded or not. Any other query on the view is a 404. The file that `requests` names is no place for these, as its answers are kept beside the snapshot and the mock does not serve them.

## What `filters.json.gz` holds

JSON:API answers a filter by the path it names, and the resources alone do not say how. So the recorder asks, in the default language, and keeps what it learned in the dump's `filters.json.gz`. Each key but one is a resource type:

| Key of a type | What it holds                                                                                 |
| ------------- | --------------------------------------------------------------------------------------------- |
| `config`      | `true` for configuration, where Drupal checks a path's first field and no more                |
| `refused`     | The fields a visitor may not filter by, of the ones the build read                            |
| `missing`     | The fields that Drupal says do not exist, although resources carry them                       |
| `specifiers`  | What a path must end with, for each field it may not end at                                   |
| `failures`    | The words of Drupal's 500, for a field or for a field and one specifier, such as `path.alias` |

These cover the fields the build read. A reader may filter by a field that they cannot see, and Drupal does not say that such a field is missing. A visitor who filters users by `mail` is refused, and one who filters them by `name` gets an empty list.

The key `hiddenFields` holds those answers, by type, reader and field. It is not a resource type, as each of those has `--` in its name. Only the `record` command writes it. A dump without it is read as before.

```json
{
  "hiddenFields": {
    "user--user": {
      "visitor": {
        "mail": {
          "state": "refused",
          "detail": "The current user is not authorized to filter by the `mail` field, given in the path `mail`."
        },
        "name": { "state": "empty", "sort": { "state": "allowed" } }
      }
    }
  }
}
```

The readers are `visitor` and `administrator`. The second is there when the recording has a token.

| `state`      | What Drupal answered                                                                                                                                        |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `refused`    | A 403, with its words in `detail`                                                                                                                           |
| `missing`    | A 400 that says the field does not exist                                                                                                                    |
| `failed`     | A 500, with its words in `detail`                                                                                                                           |
| `empty`      | A 200 with no resource, even for `IS NOT NULL`. No value a client gives will match                                                                          |
| `allowed`    | A 200, with resources for `IS NOT NULL`. The recording cannot say which value matches which resource                                                        |
| `incomplete` | A 400 that lists what the path must end with, kept in `specifiers`. `below` has the state of the one path that was then asked, which it names in its `path` |

`sort` is the state of a list sorted by the same path. It is asked for only where the filter gave a list, as Drupal refuses a path for both in the same way. A sort can be `allowed` where the filter is `empty`: JSON:API leaves out the users a visitor may not view from a filter, and not from a sort. The order then follows values that the recording does not have.

`empty` has two causes. Either no resource has a value, or JSON:API lets the reader filter none of the type. The second is `unfilterable` in the reader's access, and then `IS NULL` finds nothing either.

A path through a relationship, such as `uid.mail` on an article, is answered by the state of the field on the type it reaches. Drupal's refusal names the whole path, as `uid.entity:user.mail`, so the end of `detail` changes with it.

The fields tried are the base fields in `record/base-fields.ts`, and those the other reader saw. A field that was added to the site and that no reader sees is not known to the recorder. Each is asked for with a made-up value, then with `IS NOT NULL` and a sort when the first request gets a list. The recorder keeps the state and Drupal's words for an error, and no resource.

A type in `skipTypes` is not asked about, and has no entry. The summary of a run says how many of its requests were these.

Set `"hiddenFields": false` in the config to leave these requests out. The mock then says that a hidden field does not exist.

### Filters that Drupal fails at

Drupal answers some filters with a 500, and logs each one as an error. Those are filters by a field that is worked out when it is read, such as `path.alias` or `body.processed`, and by a list in configuration. `record` tries one of a kind and `record/failing-probes.ts` spares the site the rest. `author` tries them all.

| Like a filter that failed                                            | What the snapshot has                                 |
| -------------------------------------------------------------------- | ----------------------------------------------------- |
| The same field and path on another type                              | The words of the first one, under `failures`          |
| A property that core works out, such as `processed`, of any field    | The same                                              |
| Another list of the same type of configuration                       | The same                                              |
| A list of another type of configuration, as some types don't fail    | Nothing                                               |
| Any other of a type, once three filters of it failed in the same way | Nothing, but for what a path to a field must end with |

The mock answers a 500 where it has the words. Where it has nothing, it filters by the values that the snapshot has, and answers a list. That is often an empty one.

The rules were held against the recorded filters of the seven presets, which have 1,036 failures. A run by the rules would have caused 102 of them, from 8 to 25 on each site. Each failure that it records is one that the site had. In 29 the words were those of another failure, such as `'body' not found` for an invalid specifier.

## Inside `sanitize/`

`record` reads every type in every language before it asks for a route. Then `record/sanitize.ts` decides what is dropped, as nothing is asked for on account of a dropped resource. A type that is dropped by its name is never read.

`record/users.ts` reads the accounts last, once it is known which kept resources there are to refer to one. It asks for each by its id, as the build and as a visitor, so a site with many accounts costs requests for its authors alone. A type of accounts that the site has renamed is only known by its fields, so that one is read as a list and then limited.

`record/clean.ts` applies the rules to the whole recording, once everything but the files is read. `revise` of `write/snapshot.ts` hands it each JSON body the snapshot holds, the oracle's too. So a new kind of route needs nothing of its own, and a resource gets the same values wherever it is. `author` never sanitizes, and refuses a config with rules under `sanitize`. It takes the setting that turns sanitizing off, which changes nothing there. `config/profile.ts` reads that setting for both commands.

It takes four passes. The first gives the public files their other names, so the later ones only see those. The second finds each resource, as a stable key and a field's storage type can come from any copy. The third takes out what is dropped and replaces the values. The last is the sweep, which looks for the replaced values in what is left.

A replacement is made from the resource's type, its stable key and the field, and never from the original. `replaceValues` returns the originals with their replacements, so its result must not be printed or written. `sanitize/originals.ts` keeps them for the sweep and decides which are looked for. Nothing leaves it or the sweeper but a text with the replacements in it, and counts by place. A place is a type and a field, or a family of routes, as a path can have a name in it.

No value of configuration is replaced for being the same as somebody's name. `admin` is an account, and it can also be a theme or a role. `isConfig` in `record/clean.ts` tells configuration from content by the probe of a type's filters. When that failed, a resource with `dependencies` is configuration.

`cleanSnapshot` returns what it did as `Findings`, which has names and counts. `record/report.ts` makes the report from those, once the files are fetched. The report's texts pass through the sweeper's `mask`, in case the name of a type or a role holds an original. A new part of the report must name a field or a family of routes, and never a path or a value. `write/snapshot.ts` puts the report in place together with the snapshot. The report has no line in the manifest.

| File                             | What it owns                                                                          |
| -------------------------------- | ------------------------------------------------------------------------------------- |
| `sanitize/names.ts`              | Matching a name to a pattern, and undoing the ways a module writes a field's name     |
| `sanitize/policy.ts`             | The action of each type, and the rule a config has for a field                        |
| `sanitize/policy-hash.ts`        | The hash that tells the rules of one snapshot from those of another                   |
| `sanitize/defaults.ts`           | The built-in table                                                                    |
| `sanitize/defaults-table.ts`     | That table as Markdown, for [Sanitizing a snapshot](sanitization.md)                  |
| `sanitize/keys.ts`               | The stable key of each resource, which its replacements are made from                 |
| `sanitize/field-rules.ts`        | Which fields are replaced: by kind of resource, by name and by storage type           |
| `sanitize/values.ts`             | The made-up values, and keeping the JSON shape of what they replace                   |
| `sanitize/drops.ts`              | Which types and resources are left out, once their types are read                     |
| `sanitize/draft-parts.ts`        | Which hidden parts stay with the unpublished content they belong to                   |
| `sanitize/accounts.ts`           | Which accounts the kept resources refer to, and which files lose their last reference |
| `sanitize/document.ts`           | The resources of a body at any depth, and taking the dropped ones out                 |
| `sanitize/omissions.ts`          | Finding the names of what an answer omits, and taking them out                        |
| `sanitize/config-values.ts`      | The secrets and addresses in a value of configuration                                 |
| `sanitize/replace.ts`            | The values of one resource, and the list of what was replaced                         |
| `sanitize/originals.ts`          | The values that were replaced, and which of them are looked for                       |
| `sanitize/file-names.ts`         | The name each public file gets, and finding the old one however it is written         |
| `sanitize/forms.ts`              | The ways a value is written in a text: as it is, in HTML and in a URL                 |
| `sanitize/sweep.ts`              | Finding them in a text, and the counts of what became of each hit                     |
| `sanitize/sweep-body.ts`         | Which strings of a body are searched, and the place a hit is counted under            |
| `sanitize/requests.ts`           | Which recorded requests the snapshot can no longer answer as the site did             |
| `sanitize/themed.ts`             | Knowing an HTML page of the site, and the fixed page in its place                     |
| `sanitize/unpublished.ts`        | The rules for who reads unpublished content, and what no rule covers                  |
| `sanitize/unused.ts`             | The rules of a config that matched nothing                                            |
| `sanitize/personal.ts`           | Which kept fields look personal, and which replacements do not fit their field        |
| `sanitize/looks.ts`              | Whether a text looks like an address or a telephone number                            |
| `sanitize/kept-by-rule.ts`       | What the rules of the config keep, for the report                                     |
| `sanitize/findings.ts`           | What the cleaning did in names and counts, and the lines a run prints of it           |
| `sanitize/unpublished-report.ts` | What the report says of unpublished content                                           |
| `sanitize/report.ts`             | The shape of the report, and the report as Markdown                                   |
| `sanitize/shapes.ts`             | What `check` finds in a finished file by the shape of a value or by its key           |
| `sanitize/links.ts`              | The links in content that `check` counts, and which of them nobody else can open      |

## Recording another route

Record it from `record/routes.ts`, or from a new file in `record/` when a module has several. Call it from `record/index.ts`. Use the `record` function in `record/routes.ts` rather than the client, as it takes excluded resources and skipped types out, and keeps the route's cache headers.

Test it in `packages/snapshot/test/crawl.test.ts`, which runs a whole crawl against a small fake Drupal over HTTP. Then add the route to the fake Drupal in `read-only.test.ts` and to its `FEATURES`. That test runs every reading feature and fails on any request that is not a read.

`sanitize-planted.test.ts` records a site that has a personal value in every place, and reads each byte that was written. That site answers a path it does not know with such a value, so a new route is in the test as soon as it is recorded. Add the route to `planted-site.ts` where it takes a real answer to get that far. When a rule covers a new kind of value, plant one there.

Nothing needs a real site:

```sh
yarn vitest run packages/snapshot
```

`yarn test:coverage` holds the package to a coverage floor of its own, in `vitest.config.ts`.
