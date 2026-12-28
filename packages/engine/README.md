# decoupled-drupal-mock

[![npm](https://img.shields.io/npm/v/decoupled-drupal-mock/alpha)](https://www.npmjs.com/package/decoupled-drupal-mock)
[![Licence: GPL-2.0-or-later](https://img.shields.io/badge/licence-GPL--2.0--or--later-blue.svg)](#licence)

**Built by a human using an AI assistant.** Much of the code and documentation in this project was written with an AI coding assistant, directed and reviewed by its maintainer. The mock's answers are checked against answers recorded from a real Drupal.

Build and test a decoupled frontend without a Drupal site to run. This package answers requests to JSON:API, Decoupled Router, menus, Simple OAuth and Canvas Headless as a real Drupal does, from a recording of one.

It works with any client of those APIs. It was built for [Druxt](https://druxtjs.org), the decoupled Drupal and Nuxt framework.

## Try it

Serve a preset, then point your frontend's Drupal URL at `http://127.0.0.1:3005`:

```sh
npx decoupled-drupal-mock-umami@alpha --port 3005
```

## Presets

Each preset is a recording of one real Drupal site. Most have a [Druxt example](https://github.com/druxt/druxt-examples) you can open in your browser.

[![The Umami front page: three recipe and article cards under the site header](https://raw.githubusercontent.com/druxt/druxt-example-umami/1.0.x/docs/poster-wide.webp)](https://www.npmjs.com/package/decoupled-drupal-mock-umami)

[**Umami**](https://www.npmjs.com/package/decoupled-drupal-mock-umami) is Drupal's food magazine, in English and Spanish. [Open it in StackBlitz](https://stackblitz.com/github/druxt/druxt-example-umami/tree/1.0.x), or visit [the live site](https://umami.demo.druxtjs.org).

| Dashi                                                                                                                                                                                                                                              | Haven                                                                                                                                                                                                                              |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [![The Dashi front page, with a vegetarian pasta bake recipe at the top](https://raw.githubusercontent.com/druxt/druxt-example-dashi/1.0.x/docs/poster.webp)](https://www.npmjs.com/package/decoupled-drupal-mock-dashi)                           | [![The Haven front page, with a headline about the Amazon over a rainforest photo](https://raw.githubusercontent.com/druxt/druxt-example-haven/1.0.x/docs/poster.webp)](https://www.npmjs.com/package/decoupled-drupal-mock-haven) |
| Drupal CMS's food magazine in Drupal Canvas, in English and Spanish<br>[Preset](https://www.npmjs.com/package/decoupled-drupal-mock-dashi) · [Open in StackBlitz](https://stackblitz.com/github/druxt/druxt-example-dashi/tree/1.0.x?file=DEMO.md) | Drupal CMS's climate non-profit in Drupal Canvas<br>[Preset](https://www.npmjs.com/package/decoupled-drupal-mock-haven) · [Open in StackBlitz](https://stackblitz.com/github/druxt/druxt-example-haven/tree/1.0.x?file=DEMO.md)    |

| Mercury                                                                                                                                                                                                                                                       | Commerce                                                                                                                                                                                                                                                        |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [![The Mercury front page: the headline "Designed for flexibility, built for speed" on a blue background](https://raw.githubusercontent.com/druxt/druxt-example-mercury/1.0.x/docs/poster.webp)](https://www.npmjs.com/package/decoupled-drupal-mock-mercury) | [![The catalogue: product cards with photos and prices, beside filters for category and price](https://raw.githubusercontent.com/Decipher/decoupled-drupal-mock/1.0.x/docs/images/commerce.webp)](https://www.npmjs.com/package/decoupled-drupal-mock-commerce) |
| Drupal CMS's component library in Drupal Canvas<br>[Preset](https://www.npmjs.com/package/decoupled-drupal-mock-mercury) · [Open in StackBlitz](https://stackblitz.com/github/druxt/druxt-example-mercury/tree/1.0.x?file=DEMO.md)                            | Drupal Commerce Kickstart's demo store: 31 products and a blog<br>[Preset](https://www.npmjs.com/package/decoupled-drupal-mock-commerce) · [Open in StackBlitz](https://stackblitz.com/github/druxt/druxt-example-commerce/tree/1.0.x)                          |

[![LocalGov Drupal's demo site: a wide photo of a lake with a welcome message over it](https://raw.githubusercontent.com/Decipher/decoupled-drupal-mock/1.0.x/docs/images/localgov-wide.webp)](https://www.npmjs.com/package/decoupled-drupal-mock-localgov)

[**LocalGov**](https://www.npmjs.com/package/decoupled-drupal-mock-localgov) is LocalGov Drupal's demo council site: services, guides, directories and alerts, built from paragraphs. It has no Druxt example yet.

[![Open Social's demo community: a welcome banner over the public posts and the upcoming events](https://raw.githubusercontent.com/Decipher/decoupled-drupal-mock/1.0.x/docs/images/opensocial-wide.webp)](https://www.npmjs.com/package/decoupled-drupal-mock-opensocial)

[**Open Social**](https://www.npmjs.com/package/decoupled-drupal-mock-opensocial) is Open Social's demo community: groups, events, topics and posts. Each of its 14 members reads what Drupal lets them read. It has no Druxt example yet.

## Use it in a test

```sh
npm install --save-dev decoupled-drupal-mock@alpha decoupled-drupal-mock-umami@alpha
```

```ts
import { createDrupal } from 'decoupled-drupal-mock';
import umami from 'decoupled-drupal-mock-umami';

const drupal = createDrupal(umami(), { baseUrl: 'https://drupal.test' });
const response = await drupal.fetch('https://drupal.test/jsonapi/node/recipe?page[limit]=5');
```

## Learn more

- [Test runners](https://github.com/Decipher/decoupled-drupal-mock/blob/1.0.x/docs/test-runners.md), with an example for Jest, Vitest, Playwright and Cypress
- [Extensions](https://github.com/Decipher/decoupled-drupal-mock/blob/1.0.x/docs/extensions.md): add your own endpoints, or make an answer fail
- [Record your own site](https://github.com/Decipher/decoupled-drupal-mock/blob/1.0.x/docs/building-a-preset.md) as a preset
- [The full guide](https://github.com/Decipher/decoupled-drupal-mock#readme): the HTTP server and its options, writes and sign-in

## Licence

GPL-2.0-or-later.
