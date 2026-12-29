# decoupled-drupal-mock-commerce

[![npm](https://img.shields.io/npm/v/decoupled-drupal-mock-commerce/alpha)](https://www.npmjs.com/package/decoupled-drupal-mock-commerce)
[![Licence: GPL-2.0-or-later](https://img.shields.io/badge/licence-GPL--2.0--or--later-blue.svg)](#licence)

Built by a human using an AI assistant. Much of the code and documentation was written with an AI coding assistant, directed and reviewed by its maintainer. The mock's answers are checked against answers recorded from a real Drupal. See [AI use](https://github.com/Decipher/decoupled-drupal-mock/blob/1.0.x/docs/ai-use.md).

[Commerce Kickstart](https://www.drupal.org/project/commerce_kickstart)'s demo store, recorded from a real [Drupal Commerce](https://www.drupal.org/project/commerce) site. Build and test a storefront on its products, prices and images, with no Drupal to run.

[![The catalogue: product cards with photos and prices, beside filters for category and price](https://raw.githubusercontent.com/Decipher/decoupled-drupal-mock/1.0.x/docs/images/commerce-wide.webp)](https://stackblitz.com/github/druxt/druxt-example-commerce/tree/1.0.x)

## See it on a real site

[![Open in StackBlitz](https://developer.stackblitz.com/img/open_in_stackblitz_small.svg)](https://stackblitz.com/github/druxt/druxt-example-commerce/tree/1.0.x)

The [Druxt Commerce example](https://github.com/druxt/druxt-example-commerce) is a whole storefront for Kickstart, built with [Druxt](https://druxtjs.org), Nuxt and [UnoCSS](https://unocss.dev). It opens in your browser, with nothing to install, or you can visit [the live shop](https://commerce.demo.druxtjs.org).

| Home                                                                                                                                                         | A product                                                                                                                                                                  | Blog                                                                                                                                                         |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| ![The home page: a wide photo above tabs of products](https://raw.githubusercontent.com/Decipher/decoupled-drupal-mock/1.0.x/docs/images/commerce-home.webp) | ![A pink dining armchair, with its photo, price and description](https://raw.githubusercontent.com/Decipher/decoupled-drupal-mock/1.0.x/docs/images/commerce-product.webp) | ![The blog, with a large photo beside its first post](https://raw.githubusercontent.com/Decipher/decoupled-drupal-mock/1.0.x/docs/images/commerce-blog.webp) |

## Try it

```sh
npx decoupled-drupal-mock-commerce@alpha --port 3009
```

Then point your frontend's Drupal URL at `http://127.0.0.1:3009`. In Druxt, that is `druxt.baseUrl`. The command lists the addresses to start from.

## Use it in a test

```sh
npm install --save-dev decoupled-drupal-mock@alpha decoupled-drupal-mock-commerce@alpha
```

```js
import { createDrupal } from 'decoupled-drupal-mock';
import commerce from 'decoupled-drupal-mock-commerce';

const drupal = createDrupal(commerce(), { baseUrl: 'https://drupal.test' });
const products = await drupal.fetch('https://drupal.test/jsonapi/products/physical?include=variations,images');
```

This needs Node 18 or later. The [test runner guide](https://github.com/Decipher/decoupled-drupal-mock/blob/1.0.x/docs/test-runners.md) covers Jest, Vitest, Playwright and Cypress, and Node 16.

## What's in it

| Part     | What it holds                                                                                                      |
| -------- | ------------------------------------------------------------------------------------------------------------------ |
| Content  | 31 products with their variations, prices, images, brands and collections, 9 blog articles and a bare landing page |
| Language | English                                                                                                            |
| APIs     | Commerce API, JSON:API, Decoupled Router, JSON:API Menu Items, JSON:API Views, Decoupled Settings and Simple OAuth |
| Cart     | Always empty. A cart with items, checkout and payment are not answered                                             |
| Site     | Commerce 3.4.0 and Commerce API 1.0.0-rc9 on Drupal 11.5.1                                                         |

Its answers are checked against answers recorded from the same Drupal site.

## Sign in

Each password is the same as its account's name.

| Account  | Who it is           |
| -------- | ------------------- |
| `reader` | A signed-in visitor |

## Learn more

- [The Commerce preset in detail](https://github.com/Decipher/decoupled-drupal-mock/blob/1.0.x/docs/presets/commerce.md), including its paths and what it leaves out
- [Add your own endpoints](https://github.com/Decipher/decoupled-drupal-mock/blob/1.0.x/docs/extensions.md) with an extension
- [The other presets](https://github.com/Decipher/decoupled-drupal-mock#presets), and the engine they share
- [More Druxt examples](https://github.com/druxt/druxt-examples)

## Licence

GPL-2.0-or-later, as Drupal is.
