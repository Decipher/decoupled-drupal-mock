# Recording a preset

A preset is a snapshot of a stock Drupal site that this project publishes as a package. This page is for whoever adds one or records one again. To make a snapshot of a site of your own, read [Recording your own site](snapshot-guide.md).

Presets are recorded with the `author` command. It signs in to a running Drupal as an administrator and records every resource the mock serves. It then reads the site as an anonymous visitor to record what a visitor may see. It also records the router lookups, menus, views and decoupled settings, and the oracle, which is the list of real requests and Drupal's answers to them. Finally it replaces the site's address with a placeholder and writes a manifest with the hash of every file and the snapshot's format.

**`author` writes to the site it records.** With `identities` and `drush` set, it creates accounts, OAuth scopes and consumers, and with `writesFile` it runs the recorded writes. Run it against a throwaway copy of a site, never production. The write scripts delete what they created, and other modules may have reacted to a write with content of their own, such as an activity or a notification. That stays on the site, and the run ends by naming the types with more or fewer resources than before. Restore the site's database before you record it again.

**`author` replaces nothing.** It writes what it read as it is, so use it only on a site with demo content.

## Running it

From the repository root, install and compile the engine first, then record the site:

```sh
yarn install
yarn workspace decoupled-drupal-mock build
yarn crawl presets/umami/build.json
```

`yarn crawl` runs `author` from the source of the recorder. Each preset has its own steps in [`docs/presets/`](presets), such as how to set up its site.

A minimal `build.json`:

```json
{
  "site": "http://127.0.0.1:8906",
  "out": "presets/my-site/dump",
  "preset": "my-site",
  "languages": { "en": "" },
  "defaultLanguage": "en",
  "drupal": { "core": "11.2", "profile": "standard", "modules": {} }
}
```

`site` is the address of the site to record. `baseUrl` is its old name and still works. The versions a preset's site script installs go under `stock`, which the recorder does not read. The presets here still have those under `site`, as an object, and the address under `baseUrl`.

The snapshot is written to `out`, and the oracle beside it in `<out>.oracle/`, or to `oracleOut` when the config has it. Pass the `out` directory to `serve`, `loadPreset` or `startMock` to use it.

| Option                      | What it does                                                                                                                                                                                                                                                                                                                                                                        |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `languages`                 | Each langcode and its URL prefix, with `""` for a language that has none                                                                                                                                                                                                                                                                                                            |
| `auth`                      | `{ tokenUrl, clientId, clientSecret, scope }`, to read as an administrator. See below                                                                                                                                                                                                                                                                                               |
| `oracleFile`, `writesFile`  | The requests to record with Drupal's answers, and the write and sign-in scripts, as in `presets/umami/oracle.txt` and `presets/umami/writes.json`. A script or step `as` `anonymous` runs as a visitor and doesn't get a token, though a step's own `bearer` is still sent. Start an oracle line with an account's name to ask it as that account: `@chrishall /jsonapi/node/topic` |
| `identities`                | The accounts and OAuth consumers the mock signs in. They are created on the site first, through drush                                                                                                                                                                                                                                                                               |
| `drush`                     | `{ bin, cwd }`. Reads, through `drush php-eval`, the configuration entities JSON:API leaves out for every user, such as a block whose visibility denies every request. It also reads the order the site detects the interface language in, so a signed-in account is answered in its own language where the site ranks that first                                                   |
| `excludeUsers`, `skipTypes` | Users to leave out of the snapshot, such as the account that the recorder reads as. Types whose collections to leave out, such as orders. A recorded answer that carries one, such as a path in `routes`, keeps it. A type that the site lists in its index and answers with an error goes here too                                                                                 |
| `routes`                    | Paths to record as a visitor gets them, and as each account in `accountAccess` does, besides the ones the recorder finds. Name a route that a module adds and nothing on the site lists, such as Commerce API's `/jsonapi/carts?include=order_items`                                                                                                                                |
| `composerDir`, `patched`    | The site's Composer directory, so the manifest names what the site really runs from its lock file. With `patched`, its patches too                                                                                                                                                                                                                                                  |
| `accountAccess`             | Names of accounts in `identities`, each with a password. The recorder signs each one in and records what it may read. It needs `auth`. See [Access by account](#access-by-account)                                                                                                                                                                                                  |
| `canvasPreview`             | `{ account }`, an account of `identities` with a password. On a site with Canvas Headless, the recorder signs it in, redeems a preview assertion and records the drafts the content API answers its token, so the mock gives Canvas's draft preview                                                                                                                                 |

## Packaging it

A preset in this repository is a package under `presets/`, with the snapshot in `dump/`. Its `package.json`, `index.js`, `index.d.ts` and `bin.js` come from the template that `pack` writes a snapshot's package from. Start a new one with a `package.json` that has the preset's `version`, `description`, `keywords` and its range on the engine in `peerDependencies`, then run:

```sh
yarn presets:files
```

That writes the four files of every preset and keeps those keys as they are. To change anything else in them, change the template in `packages/snapshot/src/pack/template.ts`. `preset-files.test.ts` fails when a file of a preset is not as the template has it. The README is written by hand.

`bin.js` is the preset's own command, so `npx <package> --port 3005` serves it with nothing installed first, and `npx <package> start --port 3005` runs it in the background. npm names it after the package. The template gives it without a leading `./`, as npm removes a command with one when it publishes:

```json
{
  "bin": "bin.js",
  "files": ["bin.js", "index.js", "index.d.ts", "dump"]
}
```

`packages/engine/test/preset-command.test.ts` holds every preset under `presets/` to this. It also starts the command and reads from it.

## Modules and settings on the site

Only JSON:API is required, with its debug mode on a release that fixes SA-CORE-2026-020. Everything else widens what is recorded:

| On the site                                                            | What it adds                                                                                                                                           |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| JSON:API                                                               | The index, resources, collections and access                                                                                                           |
| Decoupled Router                                                       | Router lookups                                                                                                                                         |
| JSON:API Menu Items, JSON:API Views, Decoupled Settings                | Their routes. If the site answers a route with an error, the error is recorded or the route is skipped                                                 |
| Canvas Headless                                                        | The site data, and the content API for each path the router is asked about and each page and node. With `canvasPreview`, the drafts an editor previews |
| Core's linkset endpoint, turned on at `/admin/config/services/linkset` | Menu linksets                                                                                                                                          |
| `jsonapi.settings:read_only` set to `false`                            | Writes, for `writesFile`                                                                                                                               |
| `jsonapi.debug` set to `true` in the site's `services.yml`             | What JSON:API leaves out of a page, from the releases that fix SA-CORE-2026-020. With `drush`, `author` stops on those releases when it is off         |
| The Simple OAuth Password Grant module                                 | The password grant, for an identity with a password                                                                                                    |

To read as an administrator, `auth` needs a Simple OAuth 6 consumer with the client credentials grant and a secret, whose user has the administrator role. Its scope must grant the administrator role by role, as a token holds only the roles that the user and the scope both give. The site also needs an OAuth keypair in `simple_oauth.settings`.

## Access by account

On most sites, a signed-in account may read some things and not others. A community site is the clearest case, where a member reads the posts of the groups they belong to. Name such accounts in `accountAccess`. After the visitor's read, `author` signs each one in through `/user/login`, with its password from `identities`, and reads every type again as that account. It keeps the differences in `accounts.json.gz`:

| Recorded for each account and type | What the mock does with it                                                       |
| ---------------------------------- | -------------------------------------------------------------------------------- |
| The resources it may read          | Leaves the others out of collections, includes and related resources             |
| The fields it may not read         | Leaves them out of the document, for the type or for one resource                |
| Why Drupal refuses a resource      | Gives the same reason with the 403                                               |
| Router lookups, menus and views    | Answers with the account's own, where Drupal's answer differs from the visitor's |

Each path in `routes` is asked for as each of these accounts too. What Drupal answers an account goes into the snapshot, and anyone with the preset can read it. Name only accounts whose content you would publish.

An account that `accountAccess` does not name has no such record, and nor has one in a snapshot from before this. It reads everything, as the administrator did.

The whole site is read once for each account, so many accounts take longer. It signs each account out again, and stops when Drupal refuses that, or doesn't give a token to sign out with. The error names the account whose session is still open.

A module that decides access by who is asking should tell Drupal's caches so. Where one doesn't, Drupal can answer one account with a page it kept for another, and that is recorded. Turn off the site's `page`, `dynamic_page_cache` and `render` caches while it is recorded.

The record is of the site as it was. A test that adds a member to a group does not change what the member may read of the recorded content. Whatever a test creates, every signed-in account can read.

## Recording a module or a patch

A recording of a site with a change the preset lacks becomes an overlay of that preset: see [Overlays](overlays.md).

## Types that fail to record

- **`skipTypes`:** skips types that the site lists in its index but answers with an error. The mock answers a skipped type as an empty collection.
- **Configuration types with more than one page:** with Drupal Canvas installed, core's configuration entity query is replaced by one that refuses JSON:API's page offset. Any `page[offset]` answers 500. So the recorder reads such a type in order of its id after the first page. What comes after that page is in the order of the names, which may not be the site's order. The log names the type. It leaves the type out when a visitor can't read anything on its first page.

## Recording one again

After recording a preset again, print what changed against the branch that your pull request targets, and read it before you commit:

```sh
yarn rebuild:summary origin/1.0.x
```

The files are gzipped, so a diff of the branch doesn't show it. The pipeline prints the same summary on a merge request or a pull request. Then move the example overlays onto the new snapshot, as [Overlays](overlays.md#after-the-preset-is-recorded-again) describes.
