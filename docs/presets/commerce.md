# The Commerce preset

The reference for [`decoupled-drupal-mock-commerce`](../../presets/commerce/README.md). Its files, such as `build.json` and `dump/`, are in `presets/commerce/`. Commands run from the top of the repository.

Drupal Commerce Kickstart's demo store as fixtures for `decoupled-drupal-mock`. The store sells furniture, clothing, prints and books. It has 31 products with their variations, prices, images, brands and collections, a landing page and a blog. A storefront has a real catalogue to render and test against. It was recorded from Commerce 3.4.0 with Commerce API 1.0.0-rc9, on Drupal 11.5.1.

```js
import { createDrupal } from 'decoupled-drupal-mock';
import commerce from 'decoupled-drupal-mock-commerce';

const drupal = createDrupal(commerce(), { baseUrl: 'https://drupal.test' });
const products = await drupal.fetch('https://drupal.test/jsonapi/products/physical?include=variations,images');
```

The package also serves itself over HTTP, with nothing installed first. It takes the same options as `decoupled-drupal-mock serve`:

```sh
npx decoupled-drupal-mock-commerce@alpha --port 3009
```

npm installs the engine with it, as the preset's peer. Where npm skips peers, as with `legacy-peer-deps`, name the engine too:

```sh
npx -p decoupled-drupal-mock@alpha -p decoupled-drupal-mock-commerce@alpha decoupled-drupal-mock-commerce --port 3009
```

Point the frontend's Drupal URL at the server, here `http://127.0.0.1:3009`. Without `--port`, every preset listens on 3005, so give each its own port to run two at once. `start`, `status` and `stop` run it in the background, as for the [Umami preset](umami.md).

`drupal.fetch` needs Node 18's `Request` and `Response`. On Node 16, use the engine's axios entry point.

## What it answers

Commerce API gives Commerce's resource types names and paths of their own, and the mock answers at those:

| Resource type                                                                                                   | Path                                            | Resources |
| --------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- | --------- |
| `product--physical`                                                                                             | `/jsonapi/products/physical`                    | 22        |
| `product--media`                                                                                                | `/jsonapi/products/media`                       | 9         |
| `product-variation--physical`, `product-variation--media-physical`, `product-variation--media-license-download` | `/jsonapi/product-variations/…`                 | 22, 9, 9  |
| `taxonomy_term--product_collections`, `taxonomy_term--product_brands`                                           | `/jsonapi/taxonomy_term/…`                      | 19, 9     |
| `product-type`, `product-variation-type`                                                                        | `/jsonapi/product-types`, and so on             | 3, 4      |
| `store--online`, `currency`                                                                                     | `/jsonapi/stores/online`, `/jsonapi/currencies` | 1, 1      |

It also answers the landing page, nine blog articles, media, files, menus, views, blocks, displays and fields. Decoupled Router resolves the store's path aliases, such as `/products/black-headphones`, and `/jsonapi/decoupled/settings` gives the site's name. The images are Kickstart's own, shrunk to 1,200 pixels on their longest side.

A visitor to this site may not view stores or currencies, nor how a variation type is set up. Without a token those collections are empty. That is Drupal's answer on this site, and `tokenFor('admin')` reads them.

## What it doesn't answer

- **The cart, past an empty one.** `GET /jsonapi/carts` answers as Drupal does for a visitor with no cart, whatever `Commerce-Cart-Token` it is sent. `POST /jsonapi/cart/add` answers 404, where Drupal adds the item. So does every request that changes a cart's items.
- **Checkout and payment.** `/jsonapi/checkout/{order}` and `/jsonapi/checkout/{order}/payment` answer 404.
- **Orders, payments, customers, delivery and promotions.** The recording leaves their types out, with the site's payment gateway and mail settings. The mock answers each of them as an empty collection, to a signed-in reader too.
- **Writes to Commerce's types.** A `POST`, `PATCH` or `DELETE` on a product answers 405.

A test that needs a full cart can write its answers as an extension: see [Extensions](https://github.com/Decipher/decoupled-drupal-mock/blob/1.0.x/docs/extensions.md).

## Accounts and OAuth clients

The recording added `reader` to the site, and the mock signs it in. Its password, and the client's secret, are the same as their names.

| Account  | Role                                                                                                                  |
| -------- | --------------------------------------------------------------------------------------------------------------------- |
| `admin`  | Administrator, from the install. It has no password here and no OAuth client, so only `tokenFor('admin')` signs it in |
| `reader` | None beyond authenticated                                                                                             |

| OAuth client                   | Grants             | Acts as  |
| ------------------------------ | ------------------ | -------- |
| `decoupled-drupal-mock-reader` | Client credentials | `reader` |

## The site it was recorded from

[Commerce Kickstart's own project template](https://packagist.org/packages/centarro/commerce-kickstart-project), at the release `build.json` names, with its demo content unchanged. `site.sh` adds the modules a decoupled storefront reads Drupal through.

- **Commerce API, Druxt, Decoupled Settings and Simple OAuth are enabled.** They come from released versions. A visitor may `access druxt resources` and `read decoupled settings`, and JSON:API's read-only mode is off.
- **Kickstart's installer is patched.** Without the patch it stops with an error on Drupal 11.5. It touches the install alone, and nothing the site answers.
- **The photographs are smaller.** Kickstart's are up to 6,000 pixels wide and made up most of the package's size. `photos.php` shrinks them on the site, so the sizes Drupal gives are those of the files here.

Two of Drupal's answers may surprise you, and the mock gives the same:

- **The landing page has no layout.** Core's JSON:API doesn't serve Layout Builder's sections. [#2942975](https://www.drupal.org/node/2942975) is the issue for it.
- **Nobody may read the landing page's blocks, an administrator included.** Kickstart doesn't register which page each block belongs to, so Drupal refuses them all.

A site that patches core for this, or changes the content, answers differently. Record that as an [overlay](../overlays.md) of this preset, beside the frontend that needs it.

## Recording it again

`site.sh` stands up the site. The site's address and directory come from the environment, and so does the secret of the client that reads it:

```sh
export DECOUPLED_DRUPAL_MOCK_CLIENT_SECRET=$(openssl rand -hex 24)
presets/commerce/site.sh ../commerce-site 8911
DECOUPLED_DRUPAL_MOCK_BASE_URL=http://127.0.0.1:8911 DECOUPLED_DRUPAL_MOCK_SITE=$PWD/../commerce-site yarn crawl presets/commerce/build.json
git fetch origin
yarn rebuild:summary origin/1.0.x
```

The last step prints what changed, as for the Umami preset. Record a new site, as a cart or an order left on it by a storefront changes what Drupal answers.

## Published files and evidence

`dump/` is what the mock loads, and what this package publishes. `dump/manifest.json` names the Drupal core version of the site, the hash of every file, and the hash of every recording the tests replay.

The rest is evidence, kept in the repository and not published. `oracle.txt` lists the requests that a recording sends to a real Drupal, and `oracle/` stores Drupal's answers, which the engine's tests check against.
