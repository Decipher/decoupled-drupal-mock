# The Umami preset

The reference for [`decoupled-drupal-mock-umami`](../../presets/umami/README.md). Its files, such as `build.json` and `dump/`, are in `presets/umami/`. Commands run from the top of the repository.

Drupal's Umami demo site as fixtures for `decoupled-drupal-mock`, in English and Spanish. It was recorded from a Drupal 11.5.1 install of the `demo_umami` profile, with Decoupled Router, JSON:API Menu Items, JSON:API Views and Decoupled Settings, all from released versions.

The site also has the recipe in `recipe/` applied, so it differs from a plain Umami install. It holds what Druxt's examples need. The recipe enables the Druxt module, Simple OAuth and Decoupled Settings, and grants visitors `access druxt resources` and `read decoupled settings`, so a visitor can read configuration such as entity view displays. It also turns off JSON:API's read-only mode, adds `body` to Basic pages and adds image styles. Core's menu linksets are not turned on, so the mock answers them 404, as this site did.

```js
import { createDrupal } from 'decoupled-drupal-mock';
import umami from 'decoupled-drupal-mock-umami';

const drupal = createDrupal(umami(), { baseUrl: 'https://drupal.test' });
const index = await drupal.fetch('https://drupal.test/jsonapi');
```

The package also serves itself over HTTP, with nothing installed first. It takes the same options as `decoupled-drupal-mock serve`:

```sh
npx decoupled-drupal-mock-umami@alpha --port 3005
```

npm installs the engine with it, as the preset's peer. Where npm skips peers, as with `legacy-peer-deps`, name the engine too:

```sh
npx -p decoupled-drupal-mock@alpha -p decoupled-drupal-mock-umami@alpha decoupled-drupal-mock-umami --port 3005
```

Point the frontend's Drupal URL at the server, here `http://127.0.0.1:3005`. Without `--port`, every preset listens on 3005, so give each its own port to run two at once. A script can run it in the background. `start` returns once the server answers, and `stop` ends it. `status` says whether one runs on the port. `--yes` stops npx asking before it downloads the package, a question that would hold up a script:

```sh
npx --yes decoupled-drupal-mock-umami@alpha start --port 3005
npx --yes decoupled-drupal-mock-umami@alpha status --port 3005
npx --yes decoupled-drupal-mock-umami@alpha stop --port 3005
```

`drupal.fetch` needs Node 18's `Request` and `Response`. On Node 16, use the engine's axios entry point.

The baseline is the site as released modules answer it, and `dump/manifest.json` names each module's version.

## Accounts and OAuth clients

The recording added these to the site, and the mock signs them in. Each password, and each client's secret, is the same as its name.

| Account  | Role                                                                                                                  |
| -------- | --------------------------------------------------------------------------------------------------------------------- |
| `admin`  | Administrator, from the install. It has no password here and no OAuth client, so only `tokenFor('admin')` signs it in |
| `editor` | Editor                                                                                                                |
| `author` | Author                                                                                                                |
| `reader` | None beyond authenticated                                                                                             |

| OAuth client                   | Grants                                                                                                       | Acts as               |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------ | --------------------- |
| `decoupled-drupal-mock`        | Client credentials, refresh token                                                                            | `editor`              |
| `decoupled-drupal-mock-author` | Client credentials                                                                                           | `author`              |
| `decoupled-drupal-mock-reader` | Client credentials                                                                                           | `reader`              |
| `decoupled-drupal-mock-public` | Authorization code with PKCE, refresh token. No secret, and it redirects to `http://127.0.0.1:3000/callback` | The user who signs in |

The password grant is not installed. Simple OAuth 6 provides it as a separate module, and the site refuses it. In a test, `tokenFor('editor')` returns a token for an account directly, without going through a grant.

## A site with more

The preset is the stock site only. A site with a contrib module or a patch the preset lacks records the difference as an overlay of its own, from a recording of that site: see [Overlays](https://github.com/Decipher/decoupled-drupal-mock/blob/1.0.x/docs/overlays.md). [`examples/overlays/`](https://github.com/Decipher/decoupled-drupal-mock/tree/1.0.x/examples/overlays) holds three made that way, Druxt's language routing patches among them, which the engine's tests replay. None is published with the preset.

## Recording it again

`site.sh` stands up the site from a stock `drupal/recommended-project` on the core release `build.json` names. It installs the `demo_umami` profile and applies the recipe in `recipe/` over it. Every module the recipe installs is pinned to a release in its `composer.json`. `build.json` is the config of the recording. It doesn't name a machine or hold a secret. The site's address and directory come from the environment, and so does the secret of the client that reads it:

```sh
export DECOUPLED_DRUPAL_MOCK_CLIENT_SECRET=$(openssl rand -hex 24)
presets/umami/site.sh ../umami-site 8906
DECOUPLED_DRUPAL_MOCK_BASE_URL=http://127.0.0.1:8906 DECOUPLED_DRUPAL_MOCK_SITE=$PWD/../umami-site yarn crawl presets/umami/build.json
git fetch origin
yarn rebuild:summary origin/1.0.x
```

The last step prints what changed against the snapshot on the branch the pull request targets, as the recordings are gzipped and their diff can't be read. Name that branch if it isn't `1.0.x`, and read the summary before committing. On GitHub the pipeline puts the same summary in the job summary, and posts it as a comment on a pull request that isn't from a fork. On GitLab it saves it as a file the merge request links to. Then move the overlays in `examples/overlays/` onto the new snapshot, as [Overlays](https://github.com/Decipher/decoupled-drupal-mock/blob/1.0.x/docs/overlays.md) describes, or record them again as [their README](https://github.com/Decipher/decoupled-drupal-mock/blob/1.0.x/examples/overlays/README.md) describes.

## Published files and evidence

`dump/` is what the mock loads, and what this package publishes. `dump/manifest.json` names the Drupal core version of the site, the hash of every file, and the hash of every recording the tests replay. A manifest with no `format` is format 1, which this engine reads.

The rest is evidence, kept in the repository and not published. `oracle.txt` and `writes.json` list the requests that a recording sends to a real Drupal. `oracle/` stores Drupal's answers, and the engine's tests check against them.
