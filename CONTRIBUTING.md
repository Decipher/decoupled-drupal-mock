# Contributing

Changes go to the `1.0.x` branch, by a merge request on GitLab or a pull request on GitHub. GitLab's pipeline is the full gate: GitHub's runs the lint, type checks, tests with the coverage floor and examples, and uploads coverage to Codecov, but not the size budget, the prose linter, the link checker or the secret scan.

## Getting set up

```sh
corepack enable
yarn install
yarn workspace decoupled-drupal-mock build
```

Installing also enables the git hooks in `.githooks/`. The repository has a dev container too, and `.mise.toml` pins the same Node the pipeline uses.

## Before you push

The pre-commit hook runs the fast checks, the same as `mise run check`:

```sh
yarn lint
yarn typecheck
yarn test
```

The pipeline runs more, and each has a local command:

| Check                                                                       | Locally                                                                                                   |
| --------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| The coverage floor in `vitest.config.ts`, which `yarn test` does not apply  | `yarn test:coverage`                                                                                      |
| The size budget in `.size-limit.json`                                       | `yarn size`, after building both packages                                                                 |
| Known vulnerabilities in production dependencies                            | `yarn lint:audit`                                                                                         |
| Prose, in changed Markdown, every commit message and the description        | `yarn lint:prose:install` once, then `PROSE_BASE_SHA=$(git merge-base HEAD origin/1.0.x) yarn lint:prose` |
| Links between the repository's files                                        | CI only (lychee `--offline`)                                                                              |
| Secrets, in the whole history and inside every gzipped recording            | CI only (gitleaks)                                                                                        |
| A packed install, which refuses a `workspace:` range in a published package | CI only (`test:pack`)                                                                                     |
| The commands of the CI recipes in `examples/ci/`                            | `yarn test:recipes`, after building both packages                                                         |
| YAML and the workflows                                                      | CI only (yamllint and actionlint)                                                                         |

The prose linter reads the merge request description too. To check one before you open it, set `MERGE_REQUEST_DESCRIPTION="$(cat description.md)"` as well.

## Commit messages

Use [Conventional Commits](https://www.conventionalcommits.org), checked by commitlint in the `commit-msg` hook and in the pipeline (`yarn lint:commit`):

- The header and each body line are 100 characters at most, and the subject starts in lower case.
- A line crediting an AI tool, such as `Co-authored-by: Claude` or `Generated with Copilot`, is refused. Disclose AI use in the description instead: see below.

Merge requests are squash-merged, so give yours the title you would give its commit.

## AI use

[AI use](docs/ai-use.md) says how the project itself is built with AI, and how that is checked.

This project follows [Drupal.org's policy on AI-generated contributions](https://www.drupal.org/docs/develop/issues/issue-procedures-and-etiquette/issue-etiquette#s-ai-generated-content). If an AI tool wrote code, tests, documentation or recordings in your change, say so in the description's AI disclosure section, and name the tool and what it did. Single-line autocomplete doesn't need disclosing. Whoever opens the merge request is responsible for all of it, however it was written, and a change to what the mock answers is still checked against a real Drupal.

## A change to the engine

Check what a real Drupal answers first. To cover it with a recording, add the request to `presets/umami/oracle.txt` or a script to `presets/umami/writes.json`. Then record the preset again with `author`, as [Recording a preset](docs/preset-guide.md) describes. A recording is made again, never edited by hand. Sanitizing is not an edit by hand: `record` replaces values by declared rules before it writes a file, and the manifest says so. `author` sanitizes nothing, as the presets have demo content alone.

## A change to the recorder

`packages/snapshot` is split into modules, and lint rules hold each to its job. [Inside the recorder](docs/recorder.md) names them, and says where to add a recorded route and its test.

## A change to a command or a page

The pages for users say snapshot, preset, record and recorded requests, as the [terms](README.md#terms) define them. `yarn lint:words` refuses the old words there. A name in the code, such as `loadDump`, goes in backticks.

`yarn test:recipes` runs the commands of the recipes in `examples/ci/` against the Umami preset, once both packages are built. It needs a free port, 9260 unless `--port` names another, and publishes nothing.

## Changes that affect users

Add a changeset with `yarn changeset`. The engine, the snapshot tool and the presets are versioned together, so a changeset names each package it changes, and Changesets releases them all at one version. The examples are not published and need none.

## Releases

The maintainer cuts releases from `1.0.x`, in this order:

1. `yarn changeset version` writes the versions and changelogs.
2. `yarn install --mode=update-lockfile` brings `yarn.lock` up to date. Changesets doesn't, and each preset's peer range on the engine is in the lock file, so without this the pipeline's `yarn install --immutable` fails on the version commit.
3. Set `TOOL_VERSION` in both recipes in `examples/ci/` to the new version. `yarn test:recipes` fails until they match.
4. Commit the result.
5. `yarn changeset publish` publishes the engine, the snapshot tool and every preset.
6. End the notes of the GitHub release with this line:

   ```text
   Built by a human using an AI assistant: https://github.com/Decipher/decoupled-drupal-mock/blob/1.0.x/docs/ai-use.md
   ```

## Licence

GPL-2.0-or-later. By contributing, you agree your work is released under it.
