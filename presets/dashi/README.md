# decoupled-drupal-mock-dashi

[![npm](https://img.shields.io/npm/v/decoupled-drupal-mock-dashi/alpha)](https://www.npmjs.com/package/decoupled-drupal-mock-dashi)
[![Licence: GPL-2.0-or-later](https://img.shields.io/badge/licence-GPL--2.0--or--later-blue.svg)](#licence)

Built by a human using an AI assistant. Much of the code and documentation was written with an AI coding assistant, directed and reviewed by its maintainer. The mock's answers are checked against answers recorded from a real Drupal. See [AI use](https://github.com/Decipher/decoupled-drupal-mock/blob/1.0.x/docs/ai-use.md).

[Drupal CMS](https://www.drupal.org/drupal-cms)'s Dashi site, a food magazine built in [Drupal Canvas](https://www.drupal.org/project/canvas), recorded from a real Drupal site. Build and test a frontend on its pages, recipes and articles, in English and Spanish, with no Drupal to run.

[![The Dashi front page, with a vegetarian pasta bake recipe at the top](https://raw.githubusercontent.com/druxt/druxt-example-dashi/1.0.x/docs/poster-wide.webp)](https://stackblitz.com/github/druxt/druxt-example-dashi/tree/1.0.x?file=DEMO.md)

## See it on a real site

[![Open in StackBlitz](https://developer.stackblitz.com/img/open_in_stackblitz_small.svg)](https://stackblitz.com/github/druxt/druxt-example-dashi/tree/1.0.x?file=DEMO.md)

The [Druxt Dashi example](https://github.com/druxt/druxt-example-dashi) is a whole site on this preset, built with [Druxt](https://druxtjs.org), Nuxt and [Tailwind CSS](https://tailwindcss.com). It opens in your browser, with nothing to install.

| Recipes                                                                                                                                                 | A recipe                                                                                                                                                            | Articles                                                                                                                            |
| ------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| ![The recipes page: a featured recipe above a row of recipe cards](https://raw.githubusercontent.com/druxt/druxt-example-dashi/1.0.x/docs/recipes.webp) | ![A Thai green curry recipe, with its photo, times, ingredients and directions](https://raw.githubusercontent.com/druxt/druxt-example-dashi/1.0.x/docs/recipe.webp) | ![The articles page: a grid of article cards](https://raw.githubusercontent.com/druxt/druxt-example-dashi/1.0.x/docs/articles.webp) |

## Try it

```sh
npx decoupled-drupal-mock-dashi@alpha --port 3005
```

Then point your frontend's Drupal URL at `http://127.0.0.1:3005`. In Druxt, that is `druxt.baseUrl`. The command lists the addresses to start from.

## Use it in a test

```sh
npm install --save-dev decoupled-drupal-mock@alpha decoupled-drupal-mock-dashi@alpha
```

```js
import { createDrupal } from 'decoupled-drupal-mock';
import dashi from 'decoupled-drupal-mock-dashi';

const drupal = createDrupal(dashi(), { baseUrl: 'https://drupal.test' });
const home = await drupal.fetch('https://drupal.test/canvas/content-api?requestUri=/');
```

This needs Node 18 or later. The [test runner guide](https://github.com/Decipher/decoupled-drupal-mock/blob/1.0.x/docs/test-runners.md) covers Jest, Vitest, Playwright and Cypress, and Node 16.

## What's in it

| Part      | What it holds                                                                                                                                         |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Content   | 7 Canvas pages, 10 recipes and 8 articles, with their images, categories, tags and authors                                                            |
| Languages | English and Spanish                                                                                                                                   |
| APIs      | Canvas Headless's content API and draft preview, JSON:API, Decoupled Router, JSON:API Menu Items, JSON:API Views, Decoupled Settings and Simple OAuth |
| Site      | Dashi 1.0.1 on Drupal CMS 2.3.0 and Drupal 11.5.1                                                                                                     |

Its answers are checked against answers recorded from the same Drupal site.

## Sign in

Each password is the same as its account's name.

| Account  | Who it is                              |
| -------- | -------------------------------------- |
| `editor` | Content editor, who may preview drafts |
| `reader` | A signed-in visitor                    |

## Learn more

- [The Dashi preset in detail](https://github.com/Decipher/decoupled-drupal-mock/blob/1.0.x/docs/presets/dashi.md), including draft preview and recording it again
- [Add your own endpoints](https://github.com/Decipher/decoupled-drupal-mock/blob/1.0.x/docs/extensions.md) with an extension
- [The other presets](https://github.com/Decipher/decoupled-drupal-mock#presets), and the engine they share
- [More Druxt examples](https://github.com/druxt/druxt-examples)

## Licence

GPL-2.0-or-later, as Drupal is.
