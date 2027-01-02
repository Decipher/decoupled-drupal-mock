# Comparing snapshots

`diff` says what changed between two snapshots of a site. It works from their files alone and doesn't ask the site anything.

```sh
npx decoupled-drupal-mock-snapshot@alpha diff before after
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
| The other links of the index, which a module added                |                                                            |
| The fields of each type, and the ones that hold another kind      | Which fields differ, and in how many resources             |
| What the references of a field have in their meta                 |                                                            |
| The rules for what a visitor or an account may read               | Which resources those rules allow                          |
| The cache headers, and the order the site detects its language in |                                                            |
| What Drupal answers a filter on                                   |                                                            |
| The recorded requests and routes that have another status         | The ones that are new or gone, and those with another body |

Some of these need a closer look:

- **Fields:** a type is compared when both snapshots have a resource of it. A field without a value has no kind, and neither has an empty list, as PHP writes an empty map as one. A relationship is a reference or a list of references.
- **References:** a module can add a property to references, and JSON:API then writes it into the `meta` of each. It is shape when every reference of a field has the key in one snapshot and none has it in the other. The key is then left out where resources and recorded answers are compared. When only some references gained it, it is content.
- **Other links of the index:** a module can add a link to `/jsonapi` that leads to no type. It is named when it is new or gone, or when anything in it differs, without its address. One that looks like a type's is still listed as a type.
- **Visitor access:** publishing an article gives a visitor one more resource, which is content. It is shape when a field is gone from every resource, when the type can't be listed any more, or when a resource can't be read that is published as before.
- **Router and Canvas lookups:** each asks for one page, so its status can follow that page. It is content when a resource came or went, was published or got another path. When nothing of that happened it is shape, and so is a lookup that starts to fail with a 5xx. `record` also asks Canvas for a path that no site has, for one that it refuses and with a token that it doesn't know. Those ask for no page, so their status is always shape.

A key in the `meta` of references is said once, with the types and their fields. When every field with references has it and there are more than eight, it says so and the JSON has the list:

```text
- References gained `target_uuid` in their meta: `node--article` (`field_tags`, `uid`)
```

UUIDs and install times are different in every install of a site. `diff` matches entities by their internal id or machine name, so those aren't changes. Each type has that under a name of its own, such as `drupal_internal__nid` or `drupal_internal__profile_id`. The number of a revision is never taken for it. Configuration that has neither, such as a folder of Canvas components, is matched by its label when only one of its type has that label in each snapshot. Where sanitizing gave several resources the same internal id, it goes by their UUIDs. A reference is the same when it leads to the same thing, by its internal id, its machine name or its UUID. The number of a revision isn't a change either, as each install counts its own. An entity that kept its name under another id is one. The order of the keys in an object is no change either, and the order of a list is.

What only one of the snapshots has a record of isn't compared. The first lines say what that is. They name a type that both snapshots have when only one recorded how it can be filtered. `record` can't learn the order of language detection, so `diff` says nothing of it when both snapshots were made that way.

A reader who may not see a resource gets its type and id alone. Each install makes its UUID afresh, so nothing pairs it. `diff` counts those by type and doesn't list them as added or removed:

```text
- `block--block`: 46 on each side
```

When the numbers differ it says both. That is content, as with any resource that came or went, so `--exit-code` doesn't count it.

## Snapshots made in different ways

A difference can come from how a snapshot was made and not from the site. So `diff` first says when the two differ in one of these, which it reads from the [`snapshot` block](sanitization.md#the-snapshot-block-of-the-manifest) of the manifest:

- The access level.
- The sanitization policy. A field that is replaced in one of them alone shows as changed.
- The limits. How many resources a limited type has is no difference.
- The mode of the public files.

A type that is new in the index can be one that the new snapshot leaves out. `diff` says so when the manifest does:

```text
- en: added `node--note`, `node--order`
- en: in the index alone, as the snapshot leaves them out: `node--order`
```

A difference in how they were made is no change of shape. But a type or a field that only one of them kept is, so give both the same config before you use `--exit-code`.

When a type is limited in either snapshot, the resources that came or went are counted and not named. They may still be on the site.

## Options

| Option          | What it does                        |
| --------------- | ----------------------------------- |
| `--shape`       | Prints the shape alone              |
| `--exit-code`   | Exits with 1 when the shape changed |
| `--format json` | Prints the findings as JSON         |

Together the first two make a check for a pipeline. The output names the type and the field that changed:

```sh
npx decoupled-drupal-mock-snapshot@alpha diff published new --shape --exit-code
```

A mistake in the command exits with 1 too, and so does a folder that has no whole snapshot in it. The reason is on standard error either way.

## Finding the recorded requests

`diff`, `verify` and `check` look for the recorded requests of a snapshot in this order:

1. In `<snapshot>.oracle`.
2. In `oracle`, next to the snapshot.
3. In every other folder next to the snapshot, for a config with an `oracleOut` of its own. Links are not followed.

They take only the files that the manifest lists by their hash. When more than one folder of the third place has them, none is taken and the message names those folders.

In this repository, `yarn dump:diff <old> <new>` runs `diff`. It took two more paths before, for the folders of the recorded requests. It refuses those now and finds the folders itself.

## The JSON

Every list is whole, where the Markdown cuts a long one of the content. `from` is the old snapshot and `to` is the new one.

| Key                           | What it has                                                                                                                                                                  |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `unlike`                      | `{ what, from, to }` for each thing the two were made with differently. `what` is `access`, `policy`, `limits` or `files`, or `unknown` when one doesn't say how it was made |
| `limited`                     | The types that either snapshot has only some resources of                                                                                                                    |
| `notCompared`                 | What only one snapshot has a record of                                                                                                                                       |
| `withoutAttributes`           | `{ type, language, from, to }` with how many resources of a type have neither attributes nor relationships, nor the same UUID in both snapshots                              |
| `shape.changed`               | Whether anything of the shape changed. `--exit-code` goes by it                                                                                                              |
| `shape.drupal`                | `core` and `profile` as `{ from, to }` when they changed, `modules` and the modules in `patches`                                                                             |
| `shape.languages`             | `added`, `removed`, `prefixes` and `default`                                                                                                                                 |
| `shape.types`                 | By language, the types that were `added`, `removed` or `moved`. `leftOut` has the added or removed ones that a snapshot has in its index alone                               |
| `shape.links`                 | By language, the links of the index to something else than a type that were `added`, `removed` or `changed`                                                                  |
| `shape.fields`                | By type, the fields that were `added` or `removed`, and `kinds` with the kinds of each side                                                                                  |
| `shape.references`            | `{ key, change, everywhere, fields }` for each key that references `gained` or `lost` in their `meta`. `everywhere` is when that is every field with references              |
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

## Replaying the recorded requests

`verify` says whether the mock answers your frontend as your Drupal did. It sends each recorded request of a snapshot to the mock and holds the answer against the one that the site gave.

```sh
npx decoupled-drupal-mock-snapshot@alpha verify snapshot
```

A snapshot has recorded requests when `requests` in its config names a file of them. `verify` works from the files alone, and doesn't ask the site anything.

```text
Recorded requests: 110
Answered as the site did: 109
Not answered as the site did: 1
  data, another length: 1
GET /jsonapi/node/article?page%5Blimit%5D=7
  data: the site has 6 and the mock 7
```

It counts the mismatches by their kind, then prints each request with the first place where the answers differ. The place is a path of keys. A value of a body is never printed, and neither is a key that looks like an id, a telephone number or a text. The request is printed as it was recorded, so it can have a value in its query.

| Exit code | When                                                                     |
| --------- | ------------------------------------------------------------------------ |
| 0         | No answer differs, or only the empty lists described below do            |
| 1         | There is no whole snapshot in the folder, or it has no recorded requests |
| 3         | At least one is answered in another way                                  |

One difference is counted apart, and doesn't give exit code 3 by itself:

```text
An empty list with its links in another language, as Drupal was seen to answer: 6
```

This was seen in recordings of a site with two languages. Lists that were asked for under `/es` and had nothing in them came with links under `/en`. Drupal may keep an empty list in its cache without the language, but nobody has tried that on a cleared cache. The mock gives the links under the prefix that was asked for.

A request is counted there when the recorded list is empty and everything but the prefix in its top-level `links` is as the mock has it. The prefix has to be that of another language in the snapshot. A request with any further difference is a mismatch.

These are the rules that this repository holds its presets to:

- **Compared:** the status and the body, then the language and the cache headers where the recording has them.
- **Set aside:** the order of keys. Drupal salts the keys of the links to omitted resources, so those are set aside too. Where the site answered with a page or a text, only its status and headers are compared.
- **Omitted resources:** with `jsonapi.debug` on, Drupal names in `meta.omitted` what a reader may not see. Where the mock's answer has no such list, the rest of the answer is compared and a line of the output counts those answers. Where both have one, it is compared too.
- **Readers:** a request is asked as a visitor, or as the account that it was recorded for. `record` asks all of them as a visitor, at the administrator level too.
- **Not replayed:** the write scripts of a preset.

A snapshot can have fewer recorded requests than the file has lines. Sanitizing leaves out a request whose answer it takes something from, and the first line of the output counts the ones that remain.
