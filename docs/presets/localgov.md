# The LocalGov preset

The reference for [`decoupled-drupal-mock-localgov`](../../presets/localgov/README.md). Its files, such as `build.json` and `dump/`, are in `presets/localgov/`. Commands run from the top of the repository.

LocalGov Drupal's demo council site as fixtures for `decoupled-drupal-mock`. [LocalGov Drupal](https://localgovdrupal.org) is the Drupal distribution that councils in the United Kingdom and Ireland build together. It was recorded from release 4.0.6 on Drupal 11.5.1.

```js
import { createDrupal } from 'decoupled-drupal-mock';
import localgov from 'decoupled-drupal-mock-localgov';

const drupal = createDrupal(localgov(), { baseUrl: 'https://drupal.test' });
const services = await drupal.fetch('https://drupal.test/jsonapi/node/localgov_services_landing?sort=title');
```

The package also serves itself over HTTP, with nothing installed first. It takes the same options as `decoupled-drupal-mock serve`:

```sh
npx decoupled-drupal-mock-localgov@alpha --port 3010
```

npm installs the engine with it, as the preset's peer. Where npm skips peers, as with `legacy-peer-deps`, name the engine too:

```sh
npx -p decoupled-drupal-mock@alpha -p decoupled-drupal-mock-localgov@alpha decoupled-drupal-mock-localgov --port 3010
```

Point the frontend's Drupal URL at the server, here `http://127.0.0.1:3010`. Without `--port`, every preset listens on 3005, so give each its own port to run two at once. `start`, `status` and `stop` run it in the background, as for the [Umami preset](umami.md).

`drupal.fetch` needs Node 18's `Request` and `Response`. On Node 16, use the engine's axios entry point.

## What it answers

The site's pages are nodes. The table counts what an editor reads.

| Part of the site      | Node types, each after `localgov_`                                            | Pages       |
| --------------------- | ----------------------------------------------------------------------------- | ----------- |
| Services              | `services_landing`, `services_sublanding`, `services_page`, `services_status` | 4, 6, 18, 4 |
| Step by step          | `step_by_step_overview`, `step_by_step_page`                                  | 2, 11       |
| Guides                | `guides_overview`, `guides_page`                                              | 2, 7        |
| Directories           | `directory`, `directories_page`, `directories_venue`                          | 3, 7, 30    |
| Sites within the site | `subsites_overview`, `subsites_page`                                          | 3, 11       |
| News and events       | `newsroom`, `news_article`, `event`                                           | 1, 5, 5     |
| Publications          | `publication_cover_page`, `publication_page`                                  | 1, 5        |

It also answers 30 types of paragraph, 17 alert banners, the directories' facets, addresses and areas, media, files, menus, views, blocks, displays and fields. Decoupled Router resolves the site's path aliases. Start from these:

| Path                                | What it is                                                      |
| ----------------------------------- | --------------------------------------------------------------- |
| `/`                                 | The front page, a site within the site built from page sections |
| `/adult-health-and-social-care`     | A service's landing page                                        |
| `/national-parks-uk`                | A directory whose venues have areas on a map                    |
| `/test-subsite-demo-all-components` | A page with most of the paragraph types on it                   |

An alert banner says which pages it shows on in its `visibility` field, so the frontend decides where to put it.

## What it doesn't answer

- **A visitor's filter on paragraphs, alert banners, facets, addresses and areas.** The list is empty, as it is on the site. No module there says that a visitor may filter those types, and JSON:API then gives nothing. Include them from the page that holds them, or read the whole list.
- **Search.** The site's search pages use Search API, which JSON:API doesn't serve here.
- **View modes.** The recording leaves out `entity_view_mode--entity_view_mode`, which the site answers with a 500. Two of its view modes have no UUID.
- **Mail and search server settings.** The recording leaves their types out.
- **The files `pembrokeshire.json`, `loch-lomond.json` and `brecon.json`.** The demo's content names them, and its module doesn't include them. They answer 404 on the site too. The areas themselves are in `geo_entity--area`.

## Accounts and OAuth clients

The recording added these accounts to the site, and the mock signs them in. Each password, and each client's secret, is the same as its name.

| Account  | Role                                                                                                                  |
| -------- | --------------------------------------------------------------------------------------------------------------------- |
| `admin`  | Administrator, from the install. It has no password here and no OAuth client, so only `tokenFor('admin')` signs it in |
| `editor` | LocalGov's Editor                                                                                                     |
| `reader` | None beyond authenticated                                                                                             |

| OAuth client                   | Grants             | Acts as  |
| ------------------------------ | ------------------ | -------- |
| `decoupled-drupal-mock-editor` | Client credentials | `editor` |
| `decoupled-drupal-mock-reader` | Client credentials | `reader` |

A visitor doesn't see the pages that aren't published: 10 venues and 3 services pages. `editor` does.

## The site it was recorded from

[LocalGov's own project template](https://packagist.org/packages/localgovdrupal/localgov-project), with its demo module. `site.sh` moves the template to the release `build.json` names, and adds the modules a decoupled frontend reads Drupal through.

- **Druxt, Decoupled Settings and Simple OAuth are enabled.** They come from released versions. A visitor may `access druxt resources` and `read decoupled settings`, and JSON:API's read-only mode is off.
- **Email addresses are changed.** The demo's belong to real councils, parks and companies. Each keeps the name before the `@`, at `example.com`.
- **The videos' thumbnails are plain pictures.** Drupal fetches the real ones from YouTube as it installs the content.
- **The photographs are smaller.** They were up to 6,000 pixels wide. `publish.php` shrinks them on the site, so the sizes Drupal gives are those of the files here.

The rest of the demo's content is LocalGov's own, with its organisations' names and public phone numbers.

## Recording it again

`site.sh` stands up the site. LocalGov's demo doesn't install on SQLite, so give it an empty MySQL or MariaDB database. The script refuses one that isn't empty.

```sh
export DECOUPLED_DRUPAL_MOCK_CLIENT_SECRET=$(openssl rand -hex 24)
export DECOUPLED_DRUPAL_MOCK_DB_URL=mysql://user:password@127.0.0.1:3306/localgov
presets/localgov/site.sh ../localgov-site 8912
DECOUPLED_DRUPAL_MOCK_BASE_URL=http://127.0.0.1:8912 DECOUPLED_DRUPAL_MOCK_SITE=$PWD/../localgov-site yarn crawl presets/localgov/build.json
git fetch origin
yarn rebuild:summary origin/1.0.x
```

The last step prints what changed, as for the Umami preset.

## Published files and evidence

`dump/` is what the mock loads, and what this package publishes. `dump/manifest.json` names the Drupal core version of the site, the hash of every file, and the hash of every recording the tests replay.

The rest is evidence, kept in the repository and not published. `oracle.txt` lists the requests that a recording sends to a real Drupal, and `oracle/` stores Drupal's answers, which the engine's tests check against.
