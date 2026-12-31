# Handing on a snapshot

A frontend team can work from a snapshot without access to your Drupal. This page compares the ways to give them one, and has two pipelines that record and publish it on a schedule.

## Before you share it

**A snapshot is a copy of your site's data. Whoever makes it and whoever shares it is responsible for it.** Read [the report](sanitization.md#the-report) and run `check` first:

```sh
npx decoupled-drupal-mock-snapshot@alpha check ./snapshot
```

[What sanitizing does not do](sanitization.md#what-sanitizing-does-not-do) says what neither of them can find.

## Ways to hand it on

| Way                              | Who can read it                           | Versions                                | Storage                                                      |
| -------------------------------- | ----------------------------------------- | --------------------------------------- | ------------------------------------------------------------ |
| A package in a private registry  | Whoever has access to the registry        | One for each publish. Tests can pin one | The full size for each version, until you delete it          |
| A tarball or a CI artifact       | Whoever gets the file or can open the job | Only what you call the file             | The full size for each file. CI deletes its own after a time |
| A commit in a private repository | Whoever can read the repository, for good | The history of the repository           | The full size for each change, as the files are gzipped      |

Use a registry when several people or a pipeline need the snapshot. GitLab and GitHub both have one, and [Packing a snapshot](packing.md) has the options.

**Without a registry,** pack the snapshot and send the tarball:

```sh
npx decoupled-drupal-mock-snapshot@alpha pack ./snapshot --name @acme/site-snapshot
npm pack ./snapshot.package
```

Whoever gets it installs it beside the mock and serves it. The README in the package has the same steps:

```sh
npm install --save-dev decoupled-drupal-mock@alpha ./acme-site-snapshot-2027.3.4.tgz
npx @acme/site-snapshot --port 3005
```

**Without packing,** send or commit the folder, and serve it as it is:

```sh
npx decoupled-drupal-mock@alpha serve ./snapshot --port 3005
```

A commit stays in the history after you delete the files. So use a repository only for a small site, whose snapshot may be read by everyone who will ever have access.

## On a schedule

Copy one of these. The comments at its top say what to set:

- [GitLab CI](../examples/ci/gitlab-ci.yml), which publishes to the package registry of the project.
- [GitHub Actions](../examples/ci/github-actions.yml), which publishes to GitHub Packages.

Both do the same each week, or when you start them by hand:

1. Record the site, with the config from your repository.
2. Run `check --strict`, which stops the job when a value looks personal or secret.
3. Scan the snapshot for credentials with gitleaks.
4. Compare it with the last one that was published.
5. Pack it and publish it.

GitLab keeps the comparison as an artifact of the job, and GitHub shows it in the job summary. It names pages by their titles, so whoever can see the job can read those.

Nobody reads the report before such a job publishes. Record the site by hand first, and settle the rules in the config until the report is as you want it. Read the report again when the comparison shows a new type or field.

### What it needs

- **A config** in the repository, such as [this one](../examples/ci/snapshot.config.json). `init` writes it. Set its `out` to `snapshot`, the folder that both pipelines check and pack. The versions under `drupal` are the ones you wrote, so change them when you update the site. To read them from `composer.lock` instead, commit the config beside that file and set `composerDir`.
- **A runner that reaches the site.** A runner in the cloud can't open a staging site behind a VPN. Use one of your own inside the network.
- **The address of the site** as `SNAPSHOT_SITE_URL`. `init` writes the address itself, so change `site` to `${SNAPSHOT_SITE_URL}` and `tokenUrl` to `${SNAPSHOT_SITE_URL}/oauth/token`.
- **The secret of the OAuth client** as `SNAPSHOT_CLIENT_SECRET`, only when the config reads as an administrator.

The secret gives whoever has it an administrator's view of the site. Use a client that is only for snapshots and exists only on staging. Mask it and limit it to a protected branch, and run `teardown` when you no longer need it.

To have a run fail when your API changed, add [one more step](drupal-updates.md#in-a-pipeline).
