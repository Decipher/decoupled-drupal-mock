# Comparing snapshots

`diff` says what changed between two snapshots of a site. It works from their files alone and doesn't ask the site anything.

```sh
decoupled-drupal-mock-snapshot diff before after
```

Record the site before a Drupal update and again after it, and `diff` answers what the update did to your API.

**It names entities by their titles.** Sanitizing replaces the names of accounts and keeps the titles of content. So a comparison posted to a public pull request shows them to everyone.

## Shape and content

An update changes the shape of an API, and an editor changes its content. `diff` keeps the two apart, with the shape first.

| What it has of the shape                                          | What it has of the content                                 |
| ----------------------------------------------------------------- | ---------------------------------------------------------- |
| Drupal, its profile, its modules and their patches                |                                                            |
| The languages and their prefixes                                  |                                                            |
| The resource types of the index, and the ones that moved          | The resources that were added, removed or changed          |
| The fields of each type, and the ones that hold another kind      | Which fields differ, and in how many resources             |
| The rules for what a visitor or an account may read               | Which resources those rules allow                          |
| The cache headers, and the order the site detects its language in |                                                            |
| What Drupal answers a filter on                                   |                                                            |
| The recorded requests and routes that have another status         | The ones that are new or gone, and those with another body |

Some of these need a closer look:

- **Fields:** a type is compared when both snapshots have a resource of it. A field without a value has no kind, and neither has an empty list, as PHP writes an empty map as one. A relationship is a reference or a list of references.
- **Visitor access:** publishing an article gives a visitor one more resource, which is content. It is shape when a field is gone from every resource, when the type can't be listed any more, or when a resource can't be read that is published as before.
- **Router and Canvas lookups:** each asks for one page, so its status can follow that page. It is content when a resource came or went, was published or got another path. When nothing of that happened it is shape, and so is a lookup that starts to fail with a 5xx.

UUIDs and install times are different in every install of a site. `diff` matches entities by their internal id or machine name, so those aren't changes. An entity that kept its name under another id is one.

What only one of the snapshots has a record of isn't compared. The first lines say what that is. `record` can't learn the order of language detection, so `diff` says nothing of it when both snapshots were made that way.

## Snapshots made in different ways

A difference can come from how a snapshot was made and not from the site. So `diff` first says when the two differ in one of these, which it reads from the [`snapshot` block](sanitization.md#the-snapshot-block-of-the-manifest) of the manifest:

- The access level.
- The sanitization policy. A field that is replaced in one of them alone shows as changed.
- The limits.
- The mode of the public files.

That alone is no change of shape. But a type or a field that only one of them kept is, so give both the same config before you use `--exit-code`.

When a type is limited in either snapshot, the resources that came or went are counted and not named. They may still be on the site.

## Options

| Option          | What it does                        |
| --------------- | ----------------------------------- |
| `--shape`       | Prints the shape alone              |
| `--exit-code`   | Exits with 1 when the shape changed |
| `--format json` | Prints the findings as JSON         |

Together the first two make a check for a pipeline. The output names the type and the field that changed:

```sh
decoupled-drupal-mock-snapshot diff published new --shape --exit-code
```

A mistake in the command exits with 1 too, and so does a folder that has no whole snapshot in it. The reason is on standard error either way.

`diff` reads the recorded requests from `<snapshot>.oracle`, or from `oracle` beside the snapshot. It takes only the files that the manifest lists by their hash.

## The JSON

Every list is whole, where the Markdown cuts a long one of the content. `from` is the old snapshot and `to` is the new one.

| Key                           | What it has                                                                                                                                                                  |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `unlike`                      | `{ what, from, to }` for each thing the two were made with differently. `what` is `access`, `policy`, `limits` or `files`, or `unknown` when one doesn't say how it was made |
| `limited`                     | The types that either snapshot has only some resources of                                                                                                                    |
| `notCompared`                 | What only one snapshot has a record of                                                                                                                                       |
| `shape.changed`               | Whether anything of the shape changed. `--exit-code` goes by it                                                                                                              |
| `shape.drupal`                | `core` and `profile` as `{ from, to }` when they changed, `modules` and the modules in `patches`                                                                             |
| `shape.languages`             | `added`, `removed`, `prefixes` and `default`                                                                                                                                 |
| `shape.types`                 | By language, the types that were `added`, `removed` or `moved`                                                                                                               |
| `shape.fields`                | By type, the fields that were `added` or `removed`, and `kinds` with the kinds of each side                                                                                  |
| `shape.access`                | The types under `visitor`, by language, and the ids of `accounts`                                                                                                            |
| `shape.filters`               | The `types` whose filters changed, and those under `hiddenFields` whose hidden fields did                                                                                    |
| `shape.cache`                 | `{ answers, header, from, to }` for each cache header that changed, with `null` where a side has none. `answers` is `public` for the ones a cache may keep, and `private`    |
| `shape.languageDetection`     | `{ from, to }` when it changed, as the manifests have it under `negotiation`                                                                                                 |
| `shape.statuses`              | `{ request, from, to }` for each of `routes` and `requests`. `writes` has the write scripts of a preset                                                                      |
| `content.resources`           | For each type and language, how many there were and are, and what was `added`, `removed` or `changed` as `{ count, labels }`                                                 |
| `content.routes`, `.requests` | What was `added` or `removed`, the `statuses` that follow the content, and the `bodies` that differ                                                                          |
| `content.access`              | As `shape.access`, for the types a reader gets other resources of                                                                                                            |
| `content.writes`              | The write scripts that were `added` or `removed`                                                                                                                             |

`content` isn't there with `--shape`.
