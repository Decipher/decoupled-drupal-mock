# Packing a snapshot

`pack` writes a package around a snapshot. npm installs it like any other, and the mock serves it as it does a preset.

```sh
npx decoupled-drupal-mock-snapshot@alpha pack ./snapshot --name @acme/site-snapshot
```

That writes `./snapshot.package`. It works from the files alone, so it asks the site nothing and publishes nothing. The snapshot stays as it was.

You don't have to pack a snapshot to use it. `npx decoupled-drupal-mock@alpha serve ./snapshot` serves the folder.

## Options

| Option                 | What it does                                                                                                             |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `--name=<@scope/name>` | The name of the package. It is needed, and has to have a scope                                                           |
| `--version=<version>`  | Its version. By default it is the day the snapshot was recorded on, in UTC, such as `2027.3.4`                           |
| `--out=<folder>`       | Where it is written, by default `<snapshot>.package`. The folder must be new or empty                                    |
| `--registry=<url>`     | The registry that `npm publish` sends it to. The public npm registry is refused                                          |
| `--with-recordings`    | Adds the recorded requests, so whoever gets the package can run [`verify`](comparing.md#replaying-the-recorded-requests) |
| `--with-report`        | Adds [the report](sanitization.md#the-report) of the recording                                                           |
| `--allow-unsanitized`  | Packs a snapshot that is not sanitized                                                                                   |

`--name`, `--version` and `--registry` can also stand apart from their value, as in the example. `--out` can't.

A second snapshot of the same day would get the same version, so give that one its own.

## What is in it

| File                     | What it is                                                                 |
| ------------------------ | -------------------------------------------------------------------------- |
| `package.json`           | The name, the version and the range of engines that can serve the snapshot |
| `bin.js`                 | The command, so `npx @acme/site-snapshot --port 3005` serves it            |
| `index.js`, `index.d.ts` | The function that loads the snapshot in a test, and its types              |
| `README.md`              | How to run it, and whether it was sanitized                                |
| `dump/`                  | The snapshot                                                               |
| `oracle/`, `report/`     | The recorded requests and the report, when they were asked for             |

Only the files that the manifest lists are taken, and each has to be as it was recorded. A link is refused, as it can lead out of the snapshot. The config of the recording is never in a package.

## Who can get it

Without `--registry` the package is private, and npm refuses to publish it. `npm pack` still makes a tarball of it. With `--registry` a plain `npm publish` goes to that registry.

`pack` refuses a snapshot that is not sanitized, or that doesn't say it is. A preset is one of those.

## The engine it needs

The peer range on the engine starts at the version of the tool that recorded the snapshot or of the one that packed it, whichever is later, because an older engine ignores what it doesn't know and could serve a limited list as if it were whole. A snapshot with [rules for who reads unpublished content](sanitization.md#unpublished-content) needs a later engine. An earlier one ignores the rules, and would show that content to every account that signs in. `pack` prints which of these set the range.

## Exit codes

| Exit code | When                                                                                             |
| --------- | ------------------------------------------------------------------------------------------------ |
| 0         | The package was written                                                                          |
| 1         | An option has a mistake, a file is missing or changed, or the folder of the package is not empty |
| 4         | The snapshot is not sanitized, or the registry is the public one                                 |
