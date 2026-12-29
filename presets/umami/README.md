# decoupled-drupal-mock-umami

[![npm](https://img.shields.io/npm/v/decoupled-drupal-mock-umami/alpha)](https://www.npmjs.com/package/decoupled-drupal-mock-umami)
[![Licence: GPL-2.0-or-later](https://img.shields.io/badge/licence-GPL--2.0--or--later-blue.svg)](#licence)

Built by a human using an AI assistant. Much of the code and documentation was written with an AI coding assistant, directed and reviewed by its maintainer. The mock's answers are checked against answers recorded from a real Drupal. See [AI use](https://github.com/Decipher/decoupled-drupal-mock/blob/1.0.x/docs/ai-use.md).

Drupal's [Umami](https://www.drupal.org/docs/umami-drupal-demonstration-installation-profile) food magazine, recorded from a real Drupal site. Build and test a frontend on its recipes, articles and images, in English and Spanish, with no Drupal to run.

[![The Umami front page: three recipe and article cards under the site header](https://raw.githubusercontent.com/druxt/druxt-example-umami/1.0.x/docs/poster-wide.webp)](https://stackblitz.com/github/druxt/druxt-example-umami/tree/1.0.x)

## See it on a real site

[![Open in StackBlitz](https://developer.stackblitz.com/img/open_in_stackblitz_small.svg)](https://stackblitz.com/github/druxt/druxt-example-umami/tree/1.0.x)

The [Druxt Umami example](https://github.com/druxt/druxt-example-umami) is a whole site on this preset, built with [Druxt](https://druxtjs.org), Nuxt and [Bootstrap](https://getbootstrap.com). It opens in your browser, with nothing to install. See it live at [umami.demo.druxtjs.org](https://umami.demo.druxtjs.org).

| Recipes                                                                                                                                                           | A recipe                                                                                                                                           | Spanish                                                                                                           |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| ![The recipes page: a large brownie photo above filters for the recipe list](https://raw.githubusercontent.com/druxt/druxt-example-umami/1.0.x/docs/recipes.webp) | ![A pasta bake recipe, with its times, ingredients and method](https://raw.githubusercontent.com/druxt/druxt-example-umami/1.0.x/docs/recipe.webp) | ![The front page in Spanish](https://raw.githubusercontent.com/druxt/druxt-example-umami/1.0.x/docs/spanish.webp) |

This preset also runs a [meal planner in Vue](https://github.com/druxt/druxt-example-vue) and a [command-line tool in Node.js](https://github.com/druxt/druxt-example-nodejs).

## Try it

```sh
npx decoupled-drupal-mock-umami@alpha --port 3005
```

Then point your frontend's Drupal URL at `http://127.0.0.1:3005`. In Druxt, that is `druxt.baseUrl`. The command lists the addresses to start from.

## Use it in a test

```sh
npm install --save-dev decoupled-drupal-mock@alpha decoupled-drupal-mock-umami@alpha
```

```js
import { createDrupal } from 'decoupled-drupal-mock';
import umami from 'decoupled-drupal-mock-umami';

const drupal = createDrupal(umami(), { baseUrl: 'https://drupal.test' });
const response = await drupal.fetch('https://drupal.test/jsonapi/node/recipe?page[limit]=5');
```

This needs Node 18 or later. The [test runner guide](https://github.com/Decipher/decoupled-drupal-mock/blob/1.0.x/docs/test-runners.md) covers Jest, Vitest, Playwright and Cypress, and Node 16.

## What's in it

| Part      | What it holds                                                                                        |
| --------- | ---------------------------------------------------------------------------------------------------- |
| Content   | 10 recipes and 8 articles, with their images, categories, tags and authors                           |
| Languages | English and Spanish                                                                                  |
| APIs      | JSON:API, Decoupled Router, JSON:API Menu Items, JSON:API Views, Decoupled Settings and Simple OAuth |
| Site      | The `demo_umami` profile on Drupal 11.5.1                                                            |

Reads, writes and errors are checked against answers recorded from the same Drupal site.

## Sign in

Each password is the same as its account's name.

| Account  | Who it is           |
| -------- | ------------------- |
| `editor` | Editor              |
| `author` | Author              |
| `reader` | A signed-in visitor |

## Learn more

- [The Umami preset in detail](https://github.com/Decipher/decoupled-drupal-mock/blob/1.0.x/docs/presets/umami.md), including OAuth clients and recording it again
- [Add your own endpoints](https://github.com/Decipher/decoupled-drupal-mock/blob/1.0.x/docs/extensions.md) with an extension
- [The other presets](https://github.com/Decipher/decoupled-drupal-mock#presets), and the engine they share
- [More Druxt examples](https://github.com/druxt/druxt-examples)

## Licence

GPL-2.0-or-later, as Drupal is.
