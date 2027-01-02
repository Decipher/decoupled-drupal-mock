# decoupled-drupal-mock-snapshot

[![npm](https://img.shields.io/npm/v/decoupled-drupal-mock-snapshot/alpha)](https://www.npmjs.com/package/decoupled-drupal-mock-snapshot)
[![Licence: GPL-2.0-or-later](https://img.shields.io/badge/licence-GPL--2.0--or--later-blue.svg)](#licence)

Built by a human using an AI assistant. Much of the code and documentation was written with an AI coding assistant, directed and reviewed by its maintainer. The mock's answers are checked against answers recorded from a real Drupal. See [AI use](https://github.com/Decipher/decoupled-drupal-mock/blob/1.0.x/docs/ai-use.md).

The sanitization rules were written the same way. They are a best effort: read the report before you share a snapshot.

Record your Drupal site into a snapshot, then build and test a frontend on it without the site. [decoupled-drupal-mock](https://www.npmjs.com/package/decoupled-drupal-mock) serves the snapshot and answers as your Drupal did.

Recording only reads the site. Personal values that the tool knows are left out or replaced before a file is written.

## Try it

Answer some questions about your site. This writes `snapshot.config.json`, and can start the recording:

```sh
npx decoupled-drupal-mock-snapshot@alpha init
```

Record again later with the same config:

```sh
npx decoupled-drupal-mock-snapshot@alpha record
```

Serve what it wrote:

```sh
npx decoupled-drupal-mock@alpha serve ./snapshot --port 3005
```

Turn it into a package that others install as they do a preset:

```sh
npx decoupled-drupal-mock-snapshot@alpha pack ./snapshot --name @acme/site-snapshot
```

It needs Node 20 or later, and a Drupal with JSON:API enabled.

## Commands

| Command             | What it does                                                                      |
| ------------------- | --------------------------------------------------------------------------------- |
| `init`              | Asks about a site and writes the config                                           |
| `record`            | Records a site. `--plan` prints what it would do                                  |
| `check`             | Looks for personal and secret values in a snapshot                                |
| `diff`              | Says what changed between two snapshots                                           |
| `verify`            | Sends a snapshot's recorded requests to the mock and compares answers             |
| `pack`              | Writes a package around a snapshot, to install as you do a preset                 |
| `setup`, `teardown` | Create and remove the client that reads your site as an administrator             |
| `author`            | Records this project's presets. It writes to the site, so use it on none of yours |

`--help` lists the options.

## Learn more

- [Recording your own site](https://github.com/Decipher/decoupled-drupal-mock/blob/1.0.x/docs/snapshot-guide.md), from the first recording to serving it
- [Writing a config](https://github.com/Decipher/decoupled-drupal-mock/blob/1.0.x/docs/init.md)
- [What is left out and replaced](https://github.com/Decipher/decoupled-drupal-mock/blob/1.0.x/docs/sanitization.md), and the report of a recording
- [Handing on a snapshot](https://github.com/Decipher/decoupled-drupal-mock/blob/1.0.x/docs/handing-on.md), with pipelines for GitLab and GitHub
- [Checking a Drupal update](https://github.com/Decipher/decoupled-drupal-mock/blob/1.0.x/docs/drupal-updates.md) for changes to your API

## Licence

GPL-2.0-or-later, as Drupal is.
