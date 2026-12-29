# decoupled-drupal-mock-mercury

[![npm](https://img.shields.io/npm/v/decoupled-drupal-mock-mercury/alpha)](https://www.npmjs.com/package/decoupled-drupal-mock-mercury)
[![Licence: GPL-2.0-or-later](https://img.shields.io/badge/licence-GPL--2.0--or--later-blue.svg)](#licence)

Built by a human using an AI assistant. Much of the code and documentation was written with an AI coding assistant, directed and reviewed by its maintainer. The mock's answers are checked against answers recorded from a real Drupal. See [AI use](https://github.com/Decipher/decoupled-drupal-mock/blob/1.0.x/docs/ai-use.md).

[Drupal CMS](https://www.drupal.org/drupal-cms)'s Mercury component library, built in [Drupal Canvas](https://www.drupal.org/project/canvas) and recorded from a real Drupal site. Build and test a frontend on every one of its components, with no Drupal to run.

[![The Mercury front page: the headline "Designed for flexibility, built for speed" on a blue background](https://raw.githubusercontent.com/druxt/druxt-example-mercury/1.0.x/docs/poster-wide.webp)](https://stackblitz.com/github/druxt/druxt-example-mercury/tree/1.0.x?file=DEMO.md)

## See it on a real site

[![Open in StackBlitz](https://developer.stackblitz.com/img/open_in_stackblitz_small.svg)](https://stackblitz.com/github/druxt/druxt-example-mercury/tree/1.0.x?file=DEMO.md)

The [Druxt Mercury example](https://github.com/druxt/druxt-example-mercury) is a whole site on this preset, built with [Druxt](https://druxtjs.org), Nuxt and [UnoCSS](https://unocss.dev). It opens in your browser, with nothing to install.

| Base                                                                                                                                     | Cards                                                                                                                                                | Layout                                                                                                                               |
| ---------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| ![The base components page, with anchors and badges](https://raw.githubusercontent.com/druxt/druxt-example-mercury/1.0.x/docs/base.webp) | ![The card components page, with icon cards in several colours](https://raw.githubusercontent.com/druxt/druxt-example-mercury/1.0.x/docs/cards.webp) | ![The layout components page, with accordions](https://raw.githubusercontent.com/druxt/druxt-example-mercury/1.0.x/docs/layout.webp) |

## Try it

```sh
npx decoupled-drupal-mock-mercury@alpha --port 3007
```

Then point your frontend's Drupal URL at `http://127.0.0.1:3007`. In Druxt, that is `druxt.baseUrl`. The command lists the addresses to start from.

## Use it in a test

```sh
npm install --save-dev decoupled-drupal-mock@alpha decoupled-drupal-mock-mercury@alpha
```

```js
import { createDrupal } from 'decoupled-drupal-mock';
import mercury from 'decoupled-drupal-mock-mercury';

const drupal = createDrupal(mercury(), { baseUrl: 'https://drupal.test' });
const home = await drupal.fetch('https://drupal.test/canvas/content-api?requestUri=/');
```

This needs Node 18 or later. The [test runner guide](https://github.com/Decipher/decoupled-drupal-mock/blob/1.0.x/docs/test-runners.md) covers Jest, Vitest, Playwright and Cypress, and Node 16.

## What's in it

| Part     | What it holds                                                                                                                                         |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Content  | 8 Canvas pages, with a page each for Mercury's base, card, hero and layout components                                                                 |
| Language | English                                                                                                                                               |
| APIs     | Canvas Headless's content API and draft preview, JSON:API, Decoupled Router, JSON:API Menu Items, JSON:API Views, Decoupled Settings and Simple OAuth |
| Site     | Mercury Demo 1.1.1 on Drupal CMS 2.3.0 and Drupal 11.5.1                                                                                              |

Its answers are checked against answers recorded from the same Drupal site.

## Sign in

Each password is the same as its account's name.

| Account  | Who it is                              |
| -------- | -------------------------------------- |
| `editor` | Content editor, who may preview drafts |
| `reader` | A signed-in visitor                    |

## Learn more

- [The Mercury preset in detail](https://github.com/Decipher/decoupled-drupal-mock/blob/1.0.x/docs/presets/mercury.md), including draft preview and recording it again
- [Add your own endpoints](https://github.com/Decipher/decoupled-drupal-mock/blob/1.0.x/docs/extensions.md) with an extension
- [The other presets](https://github.com/Decipher/decoupled-drupal-mock#presets), and the engine they share
- [More Druxt examples](https://github.com/druxt/druxt-examples)

## Licence

GPL-2.0-or-later, as Drupal is.
