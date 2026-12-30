# Recording your own site

Record a Drupal site into a snapshot, and your frontend can be built and tested without that site. A snapshot is a folder of files. The mock serves it and answers JSON:API, router and menu requests as your Drupal did.

You need Node 20 or later, and a Drupal with JSON:API enabled that your machine can reach. Record a staging copy where there is one.

Built by a human using an AI assistant. See [AI use](ai-use.md).

## Your first snapshot

1. Answer some questions about the site. This writes `snapshot.config.json`, and [Writing a config](init.md) explains the questions.

   ```sh
   npx decoupled-drupal-mock-snapshot@alpha init
   ```

2. See what a recording would do. This writes nothing.

   ```sh
   npx decoupled-drupal-mock-snapshot@alpha record --plan
   ```

3. Record the site.

   ```sh
   npx decoupled-drupal-mock-snapshot@alpha record
   ```

4. Read the report, which is beside the snapshot in `snapshot.report/report.md`. It lists what was left out, and the fields that were kept and look personal.

5. Serve the snapshot, and point your frontend's Drupal URL at `http://127.0.0.1:3005`.

   ```sh
   npx decoupled-drupal-mock@alpha serve ./snapshot --port 3005
   ```

A config can be as short as this. `drupal` is what the site runs, which no visitor can read. Set `composerDir` to the folder with the site's `composer.lock` instead, and it is read from there.

```json
{
  "name": "client-staging",
  "site": "https://staging.example.org",
  "out": "snapshot",
  "drupal": { "core": "11.5.1", "modules": { "decoupled_router": "2.0.6" } }
}
```

An editor completes and checks the keys with [the schema](../packages/snapshot/schema.json). A `${NAME}` in the config is read from the environment, so a secret never has to be in the file.

## Requests to the site

**`record` only reads the site.** It sends GET and HEAD requests. When it reads as an administrator it also sends a POST to the token URL, to get or renew its token. The tool refuses to send any other request. The end of each run prints how many of each were sent.

Reading still leaves traces. Drupal fills its caches as for any visitor. As an administrator, Simple OAuth also stores the token that it gives, and Drupal updates the last access time of the account.

A run sends thousands of requests, even for a small site. [How large a site](scale.md) has figures. When the host name doesn't look like a copy, the tool takes the site for production. It then waits 250 milliseconds between requests and stops when the site struggles. `politeness` in the config sets the wait and a cap on requests:

```json
{ "politeness": { "delayMs": 500, "maxRequests": 20000 } }
```

**A recording can add errors to the site's log.** `record` tries filters by the fields of each type, to learn how the site answers them. Drupal fails at some with a 500 and logs each one. `record` tries one of each kind, which comes to between 8 and 25 on the sites of the presets. The end of the run says how many there were:

```text
Filters that the site failed to answer, which it can have logged as errors: 12. Not tried, as others like them failed: 96
```

**These failures don't stop a run on a sound site.** `stopAfterErrors` counts them apart. After that many in a row, 3 by default on a production site, `record` asks for something that the site had answered before. It stops only when that fails too. Without `stopAfterErrors` there is no such check. With `stopOn503`, a 503 to a filter stops the run as any other 503 does. Each filter counts towards `maxRequests`, and a slow one towards `stopAfterSlow`.

`staging.example.org` looks like a copy, by its first label. `staging.example.de` is taken for production, as the tool can't tell how many labels a registered domain has below a country's domain.

`setup` and `teardown` do write to a site, as the next section describes. `author` does too, and is only for this project's presets.

## Visitor or administrator

| Level                  | What is read                                                            | What the site needs               |
| ---------------------- | ----------------------------------------------------------------------- | --------------------------------- |
| `visitor`, the default | What the public reads                                                   | Nothing                           |
| `administrator`        | The same, and also configuration, hidden fields and unpublished content | A Simple OAuth client, or a token |

The snapshot leaves out [unpublished content](sanitization.md#unpublished-content) unless the config keeps it.

**There is nothing between the two.** You can't yet record what a signed-in member sees, or any other role. A type that a visitor can't read is left out by default. The action [`keep`](sanitization.md#rules) keeps it, but the snapshot doesn't say who reads it. That goes for a type that a module of your own guards with an access hook too. The mock refuses it to a visitor and shows all of it to any account that signs in.

Start as a visitor, and look at what your frontend misses. A frontend that reads its display settings from JSON:API often needs the administrator level, as a visitor may not read those.

For an administrator the site needs Simple OAuth 6 with a key pair, and an account with the role `administrator` that is made for this. Don't use user 1. A site with several languages can detect one by the account, as Umami does. Drupal then answers in the account's preferred language, whatever a path asks for. `setup` refuses an account that has one there, and prints the command that takes it off.

`setup` creates the OAuth scope and the client through drush, and prints the secret once:

```sh
npx decoupled-drupal-mock-snapshot@alpha setup --user=<name> --site-dir=<folder of the site>
```

`setup` refuses to do this on a site that may be production. With `--print` in place of `--site-dir`, it changes nothing and prints a script that you can read and run on the site's host. `teardown` removes what `setup` created. [Reading as an administrator](init.md#reading-as-an-administrator) has the order of the steps.

`setup` and `teardown` also refuse when drush would change another site than the one at `site` in the config. In a multisite, name the folder of the site for its host, or map the host to it in `sites/sites.php`. [The client `setup` creates](recorder.md#the-client-setup-creates) lists what they check.

`init` writes this part of the config:

```json
{
  "access": {
    "level": "administrator",
    "tokenUrl": "https://staging.example.org/oauth/token",
    "clientId": "snapshot",
    "clientSecret": "${SNAPSHOT_CLIENT_SECRET}",
    "scope": "snapshot"
  }
}
```

`record` refuses to read as an administrator from a site that may be production, unless the config has `"allowProduction": true`.

It also refuses to send the secret or a token to a public address that starts with `http://`, as anybody on the way could read it. Use `https://`. Where the site has none, `"allowHttpCredentials": true` in the config allows it. That isn't needed for a local or private address.

## What is recorded

Only JSON:API is required. Other modules add to what the mock can answer:

| On the site                                             | What it adds                                     |
| ------------------------------------------------------- | ------------------------------------------------ |
| Decoupled Router                                        | Router lookups                                   |
| JSON:API Menu Items, JSON:API Views, Decoupled Settings | Their routes                                     |
| Canvas Headless                                         | The site data, and the content API for each page |
| Core's linkset endpoint                                 | Menu linksets                                    |

Name an endpoint of your own in `routes`, and it is recorded as a visitor gets it:

```json
{ "routes": ["/api/store-locator?region=all"] }
```

Endpoints that take a POST aren't recorded. Write those as an [extension](extensions.md). The snapshot does not record who may edit which field, so the mock can accept a change to a field that Drupal would refuse.

Some of what the site has is left out or replaced on purpose. The mock answers a type that was left out with an empty list. [Sanitizing a snapshot](sanitization.md) says what, and how to change it. It also covers [public files](sanitization.md#public-files), and [limits](sanitization.md#limits-on-a-type) for a type with a lot of content.

## Check it against your frontend

List the requests that your frontend sends in a file, one path on each line, and name the file in `requests`:

```text
/jsonapi/node/article?page[limit]=10&sort=-created
/router/translate-path?path=/about
```

After the next recording, `verify` sends each of them to the mock and compares the answer with the one that your Drupal gave:

```sh
npx decoupled-drupal-mock-snapshot@alpha verify ./snapshot
```

## Exit codes

A run that stops writes nothing, and an earlier snapshot stays as it was. The last line says why, and the exit code says which kind of problem it was:

| Exit code | What to do                                                                                               |
| --------- | -------------------------------------------------------------------------------------------------------- |
| 1         | Correct the command or the config                                                                        |
| 2         | Look at the site. It refused a request or failed                                                         |
| 3         | Read what `--strict` found                                                                               |
| 4         | A guard stopped it, such as the one for production or the cap on requests. The message names the setting |
| 70        | Report it. The tool has a bug                                                                            |

A type whose list the site answers with a 5xx is left out and named at the end. That alone doesn't stop a run.

## Next

- [How large a site](scale.md) can be recorded, and which limits to set
- [Handing on a snapshot](handing-on.md) to another team, or recording it on a schedule
- [Checking a Drupal update](drupal-updates.md) for changes to your API
