# decoupled-drupal-mock-haven

[![npm](https://img.shields.io/npm/v/decoupled-drupal-mock-haven/alpha)](https://www.npmjs.com/package/decoupled-drupal-mock-haven)
[![Licence: GPL-2.0-or-later](https://img.shields.io/badge/licence-GPL--2.0--or--later-blue.svg)](#licence)

Built by a human using an AI assistant. Much of the code and documentation was written with an AI coding assistant, directed and reviewed by its maintainer. The mock's answers are checked against answers recorded from a real Drupal. See [AI use](https://github.com/Decipher/decoupled-drupal-mock/blob/1.0.x/docs/ai-use.md).

[Drupal CMS](https://www.drupal.org/drupal-cms)'s Haven site, a climate non-profit built in [Drupal Canvas](https://www.drupal.org/project/canvas), recorded from a real Drupal site. Build and test a frontend on its pages, blog and projects, with no Drupal to run.

[![The Haven front page, with a headline about the Amazon over a rainforest photo](https://raw.githubusercontent.com/druxt/druxt-example-haven/1.0.x/docs/poster-wide.webp)](https://stackblitz.com/github/druxt/druxt-example-haven/tree/1.0.x?file=DEMO.md)

## See it on a real site

[![Open in StackBlitz](https://developer.stackblitz.com/img/open_in_stackblitz_small.svg)](https://stackblitz.com/github/druxt/druxt-example-haven/tree/1.0.x?file=DEMO.md)

The [Druxt Haven example](https://github.com/druxt/druxt-example-haven) is a whole site on this preset, built with [Druxt](https://druxtjs.org), Nuxt and [daisyUI](https://daisyui.com). It opens in your browser, with nothing to install.

| Projects                                                                                                                                                   | Blog                                                                                                                                        | A blog post                                                                                                                               |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| ![The projects page: a wind farm photo above a row of project cards](https://raw.githubusercontent.com/druxt/druxt-example-haven/1.0.x/docs/projects.webp) | ![The blog page: three posts as cards under a wide photo](https://raw.githubusercontent.com/druxt/druxt-example-haven/1.0.x/docs/blog.webp) | ![A blog post about coral reefs, with a large photo](https://raw.githubusercontent.com/druxt/druxt-example-haven/1.0.x/docs/article.webp) |

## Try it

```sh
npx decoupled-drupal-mock-haven@alpha --port 3006
```

Then point your frontend's Drupal URL at `http://127.0.0.1:3006`. In Druxt, that is `druxt.baseUrl`. The command lists the addresses to start from.

## Use it in a test

```sh
npm install --save-dev decoupled-drupal-mock@alpha decoupled-drupal-mock-haven@alpha
```

```js
import { createDrupal } from 'decoupled-drupal-mock';
import haven from 'decoupled-drupal-mock-haven';

const drupal = createDrupal(haven(), { baseUrl: 'https://drupal.test' });
const home = await drupal.fetch('https://drupal.test/canvas/content-api?requestUri=/');
```

This needs Node 18 or later. The [test runner guide](https://github.com/Decipher/decoupled-drupal-mock/blob/1.0.x/docs/test-runners.md) covers Jest, Vitest, Playwright and Cypress, and Node 16.

## What's in it

| Part     | What it holds                                                                                                                                         |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Content  | 8 Canvas pages, 3 blog posts, 3 projects and a person profile, with their images                                                                      |
| Language | English                                                                                                                                               |
| APIs     | Canvas Headless's content API and draft preview, JSON:API, Decoupled Router, JSON:API Menu Items, JSON:API Views, Decoupled Settings and Simple OAuth |
| Site     | Haven 1.1.1 on Drupal CMS 2.3.0 and Drupal 11.5.1                                                                                                     |

Its answers are checked against answers recorded from the same Drupal site.

## Sign in

Each password is the same as its account's name.

| Account  | Who it is                              |
| -------- | -------------------------------------- |
| `editor` | Content editor, who may preview drafts |
| `reader` | A signed-in visitor                    |

## Learn more

- [The Haven preset in detail](https://github.com/Decipher/decoupled-drupal-mock/blob/1.0.x/docs/presets/haven.md), including draft preview and recording it again
- [Add your own endpoints](https://github.com/Decipher/decoupled-drupal-mock/blob/1.0.x/docs/extensions.md) with an extension
- [The other presets](https://github.com/Decipher/decoupled-drupal-mock#presets), and the engine they share
- [More Druxt examples](https://github.com/druxt/druxt-examples)

## Licence

GPL-2.0-or-later, as Drupal is.
