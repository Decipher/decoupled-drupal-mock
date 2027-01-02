# Sanitizing a snapshot

The `record` command leaves out what a visitor cannot read and replaces personal values before it writes a snapshot. It does so at both access levels. The rules for fields are applied to every resource, in the site's own types and in each recorded answer. The run prints what it left out and how many values it replaced in each field.

A value that was replaced is then looked for in the rest of the snapshot. That finds an author's name in a body or in the title of a menu link. It cannot find a person who has no account and no field, so read the report before you share a snapshot.

Built by a human using an AI assistant. Much of the code and documentation was written with an AI coding assistant, directed and reviewed by its maintainer. The mock's answers are checked against answers recorded from a real Drupal. See [AI use](ai-use.md).

The sanitization rules were written the same way. They are a best effort: read the report before you share a snapshot.

## What sanitizing does not do

- **A snapshot is a copy of the site's data.** Whoever makes it and whoever shares it is responsible for it.
- **The defaults are a best effort.** Read [the report](#the-report) before you share a snapshot.
- **The tool can't tell what a text or a picture means.** A story about a person in a body stays, and so does a face in a photo.
- **Made-up values can be traced back.** The snapshot keeps the ids of the site, so someone who has the database can look up who `user-12` is.
- **The files hold [unpublished content](#unpublished-content)** for anyone who opens them, when the config keeps it. For now the mock also shows it to every account that signs in.
- **The mock doesn't know the rules of a node access module,** such as Group. What it shows of a draft proves nothing about who may read that draft on your site.

Record a staging copy where there is one, and read it as a visitor when that is enough for your frontend.

## Before a recording

`--plan` prints what `record` would do and writes nothing. It asks the site for its index and tries the token. A type whose action depends on what a visitor reads is shown as decided after reading.

```sh
npx decoupled-drupal-mock-snapshot@alpha record --plan
```

## The report

`record` writes a report beside the snapshot. For an `out` of `snapshot` that is `snapshot.report/report.md`, and `report.json` holds the same. The report is not part of the snapshot, and it holds names and counts without a value from the site.

Start with the fields that were kept and look personal. The tool goes by the name of a field, and by an email address or a telephone number in its text. It does not know what a text means, so a story about a person is not in the list.

| Section of the report                     | What to do with it                                                                                              |
| ----------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| Types left out by default                 | Copy the setting beside a type to keep it                                                                       |
| Limited types                             | Know which lists of the mock are shorter than the site's                                                        |
| Unpublished content                       | Check that whoever gets the snapshot may read it, and which permissions no rule uses                            |
| Parts that nothing refers to              | Check them for a text that was removed or not published yet, or [leave them out](#parts-that-nothing-refers-to) |
| Fields only an administrator reads        | Check that whoever gets the snapshot may read them                                                              |
| Fields kept by a rule of the config       | Check that each is meant to be shared                                                                           |
| Choices that were kept                    | Set a field to `null` if its choice says too much                                                               |
| Replacements that are not valid           | Expect none. One that is listed is a mistake in the tool                                                        |
| Accounts by role                          | Pick an account that a test signs in as, or name one for a role that none has                                   |
| The search for replaced values            | Look at what was left in configuration, file names and longer words                                             |
| References to what is not in the snapshot | Know that the ids of drafts are in the files                                                                    |

A recording that takes the place of an earlier one takes the place of its report too.

## The `snapshot` block of the manifest

`manifest.json` has a `snapshot` block that tells whoever gets the snapshot how it was made. It names the types of the site. It never has the host name, a credential or a value.

```json
{
  "snapshot": {
    "tool": { "name": "decoupled-drupal-mock-snapshot", "version": "1.0.0" },
    "access": "administrator",
    "readOnly": true,
    "sanitize": {
      "sanitized": true,
      "profile": "default",
      "policy": "5f0c…",
      "unpublished": "drop",
      "unpublishedWithNodeAccess": "drop",
      "users": "referenced",
      "types": { "node--page": "permitted", "user--user": "keep" }
    },
    "files": "bundle",
    "limits": {},
    "lacks": ["phantomConfig", "languageDetection"]
  }
}
```

`policy` is a hash of the rules, those of the config and the built-in ones together. Snapshots with the same hash were made by the same rules. `anonymise` is there as `false` when the accounts have their real names and addresses, and `hashNames` when the public files have their real names. `unpublished` and `unpublishedWithNodeAccess` are the settings for [unpublished content](#unpublished-content), with the alternatives that the config adds. `unpublished` is `kept` in a snapshot that isn't sanitized, which has no rules for it. `unreferenced` and `unreferencedRevisions` are there when they leave [parts](#parts-that-nothing-refers-to) out. A preset has no such block.

`files` is the [mode](#public-files) the public files were kept in. When the config limits them, `limits` has the limits under `files`. Each [limited type](#limits-on-a-type) that the site has more of is there too:

```json
{
  "limits": {
    "node--article": { "newest": 500, "kept": 498 },
    "taxonomy_term--tags": { "newest": 50, "order": "first", "kept": 50, "of": 73 }
  }
}
```

`kept` is how many the snapshot has, after what is left out. `of` is how many the reader could list, and is only there when the pages that were read tell. `order` is there when the type couldn't be read newest first.

`lacks` names what only the site's own drush tells, which `record` doesn't run:

- `jsonapiDebug`: whether the site has `jsonapi.debug` on. It isn't listed when an answer named a resource that it omits, as Drupal only does that in debug mode. The manifest then has `jsonapiDebug` under `drupal`, as a preset's does. A Drupal release from before the fix for SA-CORE-2026-020 always names them, so there it proves nothing and the manifest doesn't have the key.
- `phantomConfig`: the data of configuration that JSON:API gives to nobody, such as a block that is shown on no page.
- `languageDetection`: the order the site detects its language in. The mock goes by the prefix of the URL.

## Checking a finished snapshot

`check` looks through the files of a snapshot for values that look personal or secret. It works from the files alone, without a config or access to the site. So it also works on a snapshot that somebody gave you.

```sh
npx decoupled-drupal-mock-snapshot@alpha check ./snapshot --strict
```

It prints how many it found by file, type and field, and never a value:

- An email address outside `example.com`. The made-up ones are there, so a real one there is not counted either.
- A value under a key that names a secret, as [Configuration](#configuration) lists them.
- What looks like a telephone number.
- An IP address. Loopback addresses, `0.0.0.0` and the ranges for documentation are nobody's, so they do not count. One in a private range does.

With `--strict` it exits with 3 when it finds any, so a pipeline can stop before a snapshot is published. It exits with 1 for a folder that lacks its manifest or a file.

It also counts the links in content that lead to another address than the site's own:

- **A local or private address,** such as `127.0.0.1:8080` or a name under `.test`. Nobody else can open one. A site that was built at such an address and moved later often has them in its texts. `check` gives each host with its count.
- **A file of this site at another address.** The path is that of a public file in the snapshot, so the host is most likely an earlier address of the site. `check` gives each host here too.
- **Any other website.** That is ordinary content, so there is one count for all of them.

These are no reason for `--strict` to fail. A link counts once when Drupal repeats it, as it does in the `processed` value of a text and in a language that a text has no translation for. An address in configuration or in a consumer is a setting, and does not count.

`record` replaces the address in `site` wherever it is in a text, so links to it work in the mock and are not counted. It does not know an earlier address. When the site had an earlier public address, links to its pages count as links to another website.

It does not know the rules the snapshot was made with. So it counts the values of a field that a rule keeps, and it cannot know a name that was missed. The recorded requests are checked too when they are [next to the snapshot](comparing.md#finding-the-recorded-requests). Of a public file only the text is read, and only for addresses.

Most files of a snapshot are gzipped and end in `.gz`, such as the resources, the recorded routes and the recorded requests. A plain `grep` finds nothing in them, whatever they hold. `check` unzips them, and to look for a name or a secret that you know, use `zgrep`:

```sh
find ./snapshot* -name '*.gz' -exec zgrep -il 'a name' {} +
```

## Public files

`files.mode` in the config decides what a snapshot has of the site's public files:

| Mode          | What the snapshot has                            | What a frontend gets                       |
| ------------- | ------------------------------------------------ | ------------------------------------------ |
| `bundle`      | The bytes of each file. This is the default      | The pictures, offline too. It can be large |
| `placeholder` | The path, the type and the dimensions of a file  | For now a 404. The mock can't draw one yet |
| `none`        | Nothing but the resources that describe the file | A 404                                      |

A picture is copied as it is, and nothing can tell who is in it. Use `placeholder` for a site whose pictures may not be shared.

```json
{
  "files": { "mode": "bundle", "maxFileBytes": 5000000, "maxTotalBytes": 200000000 }
}
```

A file over one of the limits gets a placeholder. There is no limit unless the config sets one. The files that kept content uses count towards `maxTotalBytes` first, directly or through a media entity. The placeholders are listed in `files.json.gz`, by the path of each file. That file also names the path below which the site serves its files. A snapshot without it has `/sites/default/files/` and no placeholder.

A file is fetched last and without credentials, and only when a kept resource describes it. The report counts the files that were left out and why:

- **Private files.** Their resources are left out too, unless a rule sets `file--file` to `keep`.
- **Files on another host.** Their resources keep the URL, apart from the name of the file.
- **Files the site refused.** `record` doesn't ask again with its token.

The files of themes and modules are not recorded. The mock only serves files below `/sites/default/files/` for now, so the files of a site that has them elsewhere answer 404.

### The names of the files

A file is often named for a person, as `jane-smith-cv.pdf` is. So in a sanitized snapshot each public file has a hash and its extension for a name, such as `c1bca20eaaf0b3a3.pdf`. The hash is made from the entity of the file. It is the same in every run and in each mode.

The new name takes the place of the old one everywhere. That includes the URLs of its image styles, a link in a text and a recorded request. A link to a public file that nothing in the recording describes gets the name `not-recorded`.

- **Folders keep their names.** The report counts the ones that hold a replaced value, and doesn't print them.
- **A frontend with the path of a file in its own code gets a 404.** Take the path from JSON:API instead.

`"sanitize": { "files": { "hashNames": false } }` keeps the real names.

## Limits on a type

`limits` in the config sets how much is read of a type with a lot of content:

```json
{
  "limits": { "node--article": { "newest": 500 }, "comment--*": { "first": 100 } }
}
```

- **`newest`** reads the resources that were created last. A type that the site doesn't sort by `created`, such as a taxonomy term, is read as with `first`. So is one whose sorted list is empty for the reader while the site's own list isn't. The log and the report say so.
- **`first`** reads in the order that the site lists the type in.

The number counts the resources that the reader gets. Some lists have none for a visitor, such as path aliases. The tool reads as many places of such a list, and one page in the order of the ids. If that has none either, the rest is not read. Later ones can have some, so the run says to raise or remove the limit to look further.

An exact name goes before a pattern, and a longer pattern before a shorter one. Drafts count towards the limit for an administrator, so fewer can be in the snapshot.

The mock then has fewer resources than the site:

- **Counts and pages differ.** A list ends where the limit was.
- **A reference can lead to nothing.** It stays, and the mock has no resource for it. The report counts these.
- **Some routes are missing.** A view that lists a resource past the limit is left out whole.
- **A part of content can be alone.** Paragraphs are a type of their own. Those of a page that was not read are kept, and are among the [parts that nothing refers to](#parts-that-nothing-refers-to).
- **A type can be left out whole.** That happens when a visitor reads none of the resources within the limit. A rule in `sanitize.types` keeps it.

A limit doesn't hold for accounts, which are read by their ids, unless `sanitize.users.keep` is `all`.

[How large a site](scale.md) has what recordings of up to 100,000 nodes took, and how to choose a limit.

## Accounts

An account is kept when a kept resource refers to it through a relationship. Its name becomes `user-<uid>` and its address `user-<uid>@example.com`. Its picture is not fetched, and the router is not asked for its path.

| Setting under `sanitize.users` | What it does                                                                       |
| ------------------------------ | ---------------------------------------------------------------------------------- |
| `keep`                         | `"referenced"` is the default. `"all"` keeps every account and `"none"` keeps none |
| `named`                        | The internal ids of accounts to keep besides, such as an editor's                  |
| `anonymise`                    | `false` keeps the real names and addresses, for a site of test accounts            |

What accounts say of each other does not keep one. A reference to an account that is not kept is emptied.

A visitor may read an account without its internal id. Then the name is made from the UUID, unless a reference has the id.

A page can thank somebody whose account is not kept, such as the author of a draft. So `record` also reads the accounts that left out content refers to. Their names and addresses are [looked for](#the-search-for-replaced-values) and get the same made-up ones, and nothing else of them is used.

An account that no content refers to is not read, so its name stays in a text. `"keep": "all"` reads every account. None is read when `skipTypes` or a `drop` rule names their type.

## Made-up values

A value that a rule replaces gets one that is valid for its field, so a frontend that parses it goes on working. The site's field configuration tells the form of a field where the snapshot has it. Otherwise the value and its key do.

| What the field held                              | What takes its place                                                         |
| ------------------------------------------------ | ---------------------------------------------------------------------------- |
| An email address                                 | An address at `example.com`                                                  |
| A link                                           | The same scheme and a made-up path, on `example.com` where it has a host     |
| A path or a fragment                             | A made-up one                                                                |
| A telephone number                               | `555-0100`, `202-555-0100` or `+12025550100`, whichever is closest in length |
| A date, with or without a time                   | The first day of 1970, written in the same way                               |
| A number, or a string that is one                | Zero, with as many decimals                                                  |
| A formatted text                                 | `Redacted.`, in the same text format                                         |
| A UUID, an IP address or a color                 | A made-up one                                                                |
| Metatags, a postal address or any other object   | Each part by its own form. The keys and the kinds of the tags stay           |
| JSON in a string                                 | JSON with the values in it replaced                                          |
| Any other text                                   | `redacted`, or the made-up name of the resource under `fake`                 |
| A choice from a list                             | It stays                                                                     |
| A boolean, or a code for a language or a country | It stays                                                                     |
| A link to an entity or a route of the site       | It stays                                                                     |

Dates are fixed and not shifted, as whoever knows one real date could work out the others.

No made-up value is valid for a choice from a list, and the choice names nobody by itself. The report counts the fields where a rule left one. Only `null` takes it out, even where the rule is one of the config. Without the field configuration, as in a visitor's snapshot, a choice looks like any other word and becomes `redacted`.

## Configuration

In a configuration entity, the value of a key that names a secret becomes `<redacted>`. Such a key has one of these words in it: `pass`, `password`, `secret`, `token`, `api_key`, `private_key`, `credential` or `dsn`. A value that is an email address becomes `redacted@example.com`. Nothing else in configuration is replaced, apart from the fields the rules know by name.

An address inside a longer text stays, and so does one that is itself a key. The search for replaced values takes out the ones that were also the whole of some field.

## The search for replaced values

Each value a rule replaced is looked for in every body, in the recorded routes and in their paths. Its replacement takes its place, so a title that names an author has the made-up name that the author's account has. The search holds the values in memory, and only counts leave it.

- **An address** is replaced wherever it is.
- **A name** is replaced when it is a whole word. In a link it is found in its encoded form, and in markup too. A name that is one word of letters is only found in the case it was written in.
- **Any other value** needs a space, a digit or a web address in it, as one word can be a choice from a list. It is not looked for when several resources hold it, unless it is a secret of the configuration.
- **A number** is replaced with a zero, in a text and where it stands alone.

Some of the values are ordinary words. An account called `editor` would lose that word from every sentence. So these are not looked for:

- A value of fewer than six characters.
- A name that is the word for a role, such as `author` or `administrator`.
- A name of one word that the site's own configuration, types or fields use too.
- A value that is the same as a whole value of configuration, such as the label of a block.
- A date, a UUID, a town or a postcode, and anything from a metatag.

The report says how many accounts were looked for that are not in the snapshot.

The run counts how often the names among them still stand, by type and field. It also counts the names that were looked for and that stay:

- **In configuration.** Only addresses and secrets are taken out there.
- **In the folder of a file.** The mock finds the file by it, so changing it would lose the image. Rename the folder on the site, or leave its type out. The name of a file counts here too when it is kept, as a private file's is.
- **Inside a longer word**, or with its words joined as in `sam-planted.html`.

A field or a property that a rule of the config keeps is not searched.

## Recorded requests

The requests file is evidence of what Drupal answered, and a sanitized snapshot cannot give every one of those answers. So `record` leaves a request out of the recordings for any of these reasons:

- Its answer had a resource that is left out or named one among what it omits, or is a page that counts such resources or links to them.
- It is a page with others before it, and its type lost a resource. The resources after that one move up a place.
- Its query goes through a relationship that was emptied.
- Its query filters or sorts by a field with a replaced value. Drupal answered in the order of the real ones.
- Its URL has a value that was replaced. The name of a file is no reason, as the new one takes its place there.
- It asks for a type that is left out, so it was not sent.

A request whose answer only had values replaced stays, with the same replacements as the resources. The run counts the requests left out, by reason. A route is different: the mock has to answer a view or a menu, so a recorded route is rewritten and stays.

A request that goes by resources past a [limit](#limits-on-a-type) is left out as well. That includes a list of a limited type with a next page.

A type in `skipTypes` counts as left out here too, and so does a query that goes by a field of one, such as `filter[field_note.title]`. The references to such a type stay. So a filter by the `id` or the `meta` of one stays too, as the mock answers it like the site.

## HTML pages

A site answers some paths with a page of its theme, such as a 404. The snapshot keeps the status and the headers of that answer. A short fixed page takes the place of the body, so none of the site's markup or inline settings is in the files.

## Rules

The config changes what happens to a type or a field:

```json
{
  "sanitize": {
    "users": { "named": [12] },
    "types": {
      "node--press_release": "drop",
      "acme_ledger--*": "keep"
    },
    "fields": {
      "node--office.field_email": "keep",
      "node--person.field_phone": "fake",
      "*.field_notes": "redact"
    }
  }
}
```

Each resource type gets one of four actions:

| Action      | What a snapshot keeps                                                                 |
| ----------- | ------------------------------------------------------------------------------------- |
| `keep`      | What was read, all of it                                                              |
| `permitted` | What a visitor reads, and [unpublished content](#unpublished-content) that has a rule |
| `seen`      | What a visitor reads                                                                  |
| `drop`      | Nothing                                                                               |

A rule that matches nothing on the site is named at the end of the run, as it can be a misspelt one. A rule for a field of a type that has no resources is not, as nothing tells what fields it has. A type that is never read cannot be turned on. A rule to keep one stops the run before it sends a request.

With `--strict` a rule that matched nothing stops the run too, with exit code 3 and before a file is written. So does a replaced value that is left in configuration, in the folder of a file or inside a longer word.

### Unpublished content

Unpublished content is left out by default. A frontend for the people who write the content can need it, and only an administrator reads it. This keeps unpublished nodes, media, content blocks and taxonomy terms, with the rules for who reads one on the site:

```json
{ "sanitize": { "unpublished": "roles" } }
```

**Whoever gets the snapshot can read every draft in it**, whatever the rules say. `record` and `record --plan` warn of that when it is on.

`sanitize.unpublished` says what happens to it:

- **`"drop"`** is the default and leaves it out.
- **`"roles"`** keeps it with the rules.
- **An object** keeps it too, and adds to the rules for a module that has a permission of its own.

```json
{
  "sanitize": {
    "unpublished": {
      "node": {
        "read": [{ "permissions": ["access content", "view any article drafts"] }],
        "listed": []
      }
    }
  }
}
```

The keys are entity types and not resource types. `read` says who reads a resource directly, such as by its id. `listed` says who still finds it in a list that is filtered, or sorted by anything but its id. An account needs every permission of one alternative. With `"own": true` it also has to be the author. The built-in alternatives stay, and the config cannot take one away.

The report lists the permissions that the rules go by and a role of the site holds. It also lists the ones that no rule uses and that seem to be about unpublished content, such as `view latest version`. The run warns of those, as the rules can then let an account read less than the site does, or more. The tool goes by their names, so check them on your site.

Unpublished content of any other type is left out, as no rule says who reads it. The report names those types. That goes for a type that the site has renamed too. The action `keep` on a type keeps it without a rule, even when `sanitize.unpublished` is `drop`. `record` and `record --plan` warn of that too.

A type that a visitor reads nothing of is left out whole, with its unpublished content. The report names those that have any, with how many of their resources it is: `node--order (2 of 3)`. Set such a type to `permitted` to have it follow `sanitize.unpublished`:

```json
{ "sanitize": { "unpublished": "roles", "types": { "node--order": "permitted" } } }
```

For now the mock doesn't go by the rules. It shows an unpublished resource to any account that signs in.

A resource can be published in one language and unpublished in another. Both copies stay then, with every setting. A type set to `drop` has neither.

The rules are Drupal's own, taken from the answers of Drupal 11.5.1. The ones for `view any unpublished content` are used when the site has Content Moderation. That is a core module, so no lock file tells. The recorder goes by the module list, the configuration, the `moderation_state` of the content and the permissions of the roles.

#### The parts of unpublished content

A paragraph of a draft is published itself. A visitor can't read it all the same, as Paragraphs gives a paragraph the access of its parent. The snapshot keeps such a part with the draft, and the parts below it too. It follows the relationships of the draft, and what counts as a [part](#parts-that-nothing-refers-to) is told in the same way as for the parts that nothing refers to.

**The snapshot has no rule for who reads a part.** The rules can refuse an account the draft, and the account can still get a part of it by its id. The report counts these parts by type, and the run warns of them.

A part is left out in these cases:

- **The draft is left out.** `"unpublished": "drop"` leaves out the parts of every draft, even where a rule keeps the type of the draft.
- **Its type is left out by a rule.** Set the type of a part to `seen` or `drop` to keep a draft without it.
- **It is unpublished itself.** No rule covers the type of a part.
- **A page that visitors read has it too.** The visitor could not read it there, so the draft is not the reason.
- **Its type is hidden on the site.** That is so when visitors read none of the type, and a page that they read has one.

When only drafts have a type, nothing tells whether the site hides that type by a permission of its own. Its parts are then kept. Set the type to `drop` when they are not to be shared.

A page, an account or a file that a draft refers to is no part, so it is kept or left out as without the draft. A part that only a text of the draft names, such as an embedded one, is not followed.

#### Beside a node access module

Group, Domain and some other modules decide who reads a node in their own way. A snapshot can't hold their rules. When the module list names one, unpublished nodes are left out even with `"unpublished": "roles"`, and the run goes on. Add `"unpublishedWithNodeAccess": "keep"` to keep them with the built-in rules. The action `keep` on a node type keeps them too. The mock can then show a node to an account that the site refuses.

A config with an empty `drupal.modules` and no `composerDir` gives nothing to check. `"unpublished": "roles"` keeps the nodes then, and the run warns of it.

The modules it knows are `content_access`, `domain`, `forum_access`, `group`, `node_view_permissions`, `nodeaccess`, `permissions_by_term`, `private_content`, `tac_lite`, `unpublished_node_permissions` and `view_unpublished`. The list says what is installed, which is not always turned on.

### Parts that nothing refers to

A paragraph is a part of a page and has no page of its own. A site can still give a visitor one that was taken off its page. It also gives the latest saved revision of one, while the page refers to an earlier revision. So a snapshot can have a text that no page of the site shows.

The report counts both by type, and warns when there are any. They stay unless the config leaves them out:

```json
{
  "sanitize": { "unreferenced": "drop", "unreferencedRevisions": "drop" }
}
```

- **`unreferenced`** is for a part that nothing kept refers to, or that only such a part refers to. No page loses anything without it.
- **`unreferencedRevisions`** is for a part that is only referred to at another revision than the one the snapshot holds. The page loses that part, as the snapshot doesn't have the revision that the page shows. When it was kept for a draft, the parts below it go as well.

A type is one of parts when something refers to it at a revision, as Entity Reference Revisions does. So is one whose resources have a `parent_id` and a `parent_type`. A type with a `path` never is, so a page that nothing links to is not counted. A UUID in a field counts as a reference too, such as the one of an embedded part.

A type that a rule sets to `keep` keeps all its parts. `--strict` doesn't stop at any of them, as a visitor can read them on the site.

### Turning it off

A demo site has nobody's data in it, and its snapshot can hold everything that was read. That takes both of these keys, with no rule beside them:

```json
{
  "sanitize": { "profile": "off", "acknowledge": "unsanitized" }
}
```

The run warns that the snapshot is a full copy of what the reader could read. [Its manifest](#the-snapshot-block-of-the-manifest) has `"sanitized": false` under `snapshot.sanitize`, and `check` says so too. [`pack`](packing.md) refuses it unless `--allow-unsanitized` is given. There is no report. `"sanitize": false` is refused, and so is one of the keys without the other.

### The built-in rules

A rule in the config comes first and this table is next. A type that is in neither takes the fallback. That is `drop` when a visitor reads nothing of the type, unless all of it is unpublished or a kept draft has parts of the type. Otherwise it is `permitted`.

[Unpublished content](#unpublished-content) is left out, unless the config keeps it. A resource that is published and hidden from visitors is left out, unless it is [a part of unpublished content](#the-parts-of-unpublished-content).

What is dropped is in no collection and no recorded answer, and a relationship to it is emptied. References to an entity that nobody could read are left as Drupal wrote them, unless Drupal named it.

#### Resources that Drupal names and nobody could read

A site with `jsonapi.debug` on names each resource that it omits from a list, by its UUID. When nobody could read it, nothing tells a draft from a hidden page or a block. So its type decides, and the UUID stays only when the type's action is `keep`. To have the drafts of a type named too, set the type to `keep`. The values that a recorded request filtered such a resource by go or stay with its UUID.

A site can rename its types, so the table also names fields. They are used for a type whose name is not in the table. A row marked unverified comes from reading source code, and no live site has confirmed it.

<!-- defaults:start -->

| Types                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | Default      | Known by these fields when renamed                                        | Basis                                                        |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------ | ------------------------------------------------------------------------- | ------------------------------------------------------------ |
| `consumer--consumer`, `oauth2_scope--oauth2_scope`, `oauth2_token_type--oauth2_token_type`, `oauth2_token--*`, `action--action`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | Never read   | Not known                                                                 | What the recorder skips today                                |
| `user--user`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | `keep`       | `preferred_langcode`, `preferred_admin_langcode`, or `display_name` alone | Every preset                                                 |
| `user_role--user_role`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | `keep`       | Not known                                                                 | Every preset. The mock reads roles to sign an account in     |
| `base_field_override--base_field_override`, `block--block`, `block_content_type--block_content_type`, `configurable_language--configurable_language`, `date_format--date_format`, `editor--editor`, `entity_form_display--entity_form_display`, `entity_form_mode--entity_form_mode`, `entity_view_display--entity_view_display`, `entity_view_mode--entity_view_mode`, `field_config--field_config`, `field_storage_config--field_storage_config`, `filter_format--filter_format`, `image_style--image_style`, `language_content_settings--language_content_settings`, `media_type--media_type`, `menu--menu`, `node_type--node_type`, `responsive_image_style--responsive_image_style`, `taxonomy_vocabulary--taxonomy_vocabulary`, `view--view`, `workflow--workflow` | `keep`       | Not known                                                                 | The Umami preset                                             |
| `component--component`, `content_template--content_template`, `pattern--pattern`, `page_variant--page_variant`, `js_component--js_component`, `asset_library--asset_library`, `brand_kit--brand_kit`, `folder--folder`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | `keep`       | Not known                                                                 | The Haven preset                                             |
| `file--file`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | `seen`       | Not known                                                                 | Every preset                                                 |
| `comment--*`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | `seen`       | `thread`, `field_name`, `entity_type`                                     | The Open Social preset                                       |
| `easy_email--*`, `easy_email_override--*`, `symfony_mailer_lite_transport--*`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | `drop`       | `recipient_address`, `body_html`                                          | The Haven preset. Sent mail, and how mail is sent            |
| `search_api_server--*`, `eca--*`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | `drop`       | Not known                                                                 | The Haven preset. Servers and automation                     |
| `contact_message--*`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | `drop`       | `contact_form`, `mail`                                                    | Drupal core's source. Unverified                             |
| `webform_submission--*`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | `drop`       | `webform_id`, `in_draft`                                                  | Webform's source. Unverified                                 |
| `commerce_order--*`, `order--*`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | `drop`       | `order_items`, `order_number`                                             | The source of Commerce and Commerce API. Unverified          |
| `commerce_order_item--*`, `order-item--*`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | `drop`       | `purchased_entity`, `unit_price`, `quantity`                              | The source of Commerce and Commerce API. Unverified          |
| `commerce_payment--*`, `commerce_payment_method--*`, `commerce_payment_gateway--*`, `payment`, `payment--*`, `payment-method--*`, `payment-gateway`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | `drop`       | `payment_gateway`, `remote_id`                                            | The source of Commerce and Commerce API. Unverified          |
| `profile--*`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | `drop`       | `profile_type`, `is_default`                                              | The Open Social preset. A Commerce customer is a profile too |
| `key--*`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | `drop`       | `key_type`, `key_provider`                                                | Key's source. Unverified                                     |
| `event_enrollment--*`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | `drop`       | `field_event`, `field_account`                                            | The Open Social preset. Who goes to an event                 |
| `message--*`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | `drop`       | `template`, `arguments`                                                   | The Open Social preset. Notices that name people             |
| `activity--*`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | The fallback | `field_activity_output_text`                                              | The Open Social preset. Its text names people                |
| `group_content--*-group_membership`, `group_relationship--*-group_membership`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | The fallback | `plugin_id`, `gid`, `group_roles`                                         | The Open Social preset. Its label is the name of an account  |
| Everything else                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | The fallback |                                                                           |                                                              |

<!-- defaults:end -->

The table is made from `packages/snapshot/src/sanitize/defaults.ts`, and a test fails when the two differ. After a change there, write it again:

```sh
yarn vitest run packages/snapshot/test/sanitize-defaults.test.ts -u
```
