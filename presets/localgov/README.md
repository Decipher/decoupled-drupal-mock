# decoupled-drupal-mock-localgov

[![npm](https://img.shields.io/npm/v/decoupled-drupal-mock-localgov/alpha)](https://www.npmjs.com/package/decoupled-drupal-mock-localgov)
[![Licence: GPL-2.0-or-later](https://img.shields.io/badge/licence-GPL--2.0--or--later-blue.svg)](#licence)

Built by a human using an AI assistant. Much of the code and documentation was written with an AI coding assistant, directed and reviewed by its maintainer. The mock's answers are checked against answers recorded from a real Drupal. See [AI use](https://github.com/Decipher/decoupled-drupal-mock/blob/1.0.x/docs/ai-use.md).

[LocalGov Drupal](https://localgovdrupal.org)'s demo council site, recorded from a real install. Build and test a council's frontend on its services, guides, directories and alerts, with no Drupal to run.

![LocalGov Drupal's demo site: a wide photo of a lake with a welcome message over it](https://raw.githubusercontent.com/Decipher/decoupled-drupal-mock/1.0.x/docs/images/localgov-wide.webp)

## Try it

```sh
npx decoupled-drupal-mock-localgov@alpha --port 3010
```

Then point your frontend's Drupal URL at `http://127.0.0.1:3010`. In [Druxt](https://druxtjs.org), that is `druxt.baseUrl`. The command lists the addresses to start from.

## The site it holds

These are the recorded site's own pages, in LocalGov's theme. The preset gives you their content, and your frontend draws them.

| Home                                                                                                                                                              | A service                                                                                                                                                                    | A directory                                                                                                                                                                   |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ![The home page: a photo of a lake with a welcome message](https://raw.githubusercontent.com/Decipher/decoupled-drupal-mock/1.0.x/docs/images/localgov-home.webp) | ![Adult health and social care, with links to its most used pages](https://raw.githubusercontent.com/Decipher/decoupled-drupal-mock/1.0.x/docs/images/localgov-service.webp) | ![National Parks in the UK, with a search box, filters and a map](https://raw.githubusercontent.com/Decipher/decoupled-drupal-mock/1.0.x/docs/images/localgov-directory.webp) |

## Use it in a test

```sh
npm install --save-dev decoupled-drupal-mock@alpha decoupled-drupal-mock-localgov@alpha
```

```js
import { createDrupal } from 'decoupled-drupal-mock';
import localgov from 'decoupled-drupal-mock-localgov';

const drupal = createDrupal(localgov(), { baseUrl: 'https://drupal.test' });
const services = await drupal.fetch('https://drupal.test/jsonapi/node/localgov_services_landing?sort=title');
```

This needs Node 18 or later. The [test runner guide](https://github.com/Decipher/decoupled-drupal-mock/blob/1.0.x/docs/test-runners.md) covers Jest, Vitest, Playwright and Cypress, and Node 16.

## What's in it

| Part       | What it holds                                                                                                            |
| ---------- | ------------------------------------------------------------------------------------------------------------------------ |
| Content    | 125 pages: services, guides, step by step pages, directories, news, events, publications and small sites within the site |
| Components | 30 types of paragraph, such as accordions, tabs, key facts and calls to action                                           |
| Alerts     | 17 alert banners, with the pages each one shows on                                                                       |
| Maps       | 15 addresses and 17 areas, such as the national parks' boundaries                                                        |
| Language   | English                                                                                                                  |
| APIs       | JSON:API, Decoupled Router, JSON:API Menu Items, JSON:API Views, Decoupled Settings and Simple OAuth                     |
| Site       | LocalGov Drupal 4.0.6 on Drupal 11.5.1                                                                                   |

Its answers are checked against answers recorded from the same Drupal site.

## Sign in

Each password is the same as its account's name.

| Account  | Who it is                                                |
| -------- | -------------------------------------------------------- |
| `editor` | An editor, who also reads the 13 pages not published yet |
| `reader` | A signed-in visitor                                      |

## Learn more

- [The LocalGov preset in detail](https://github.com/Decipher/decoupled-drupal-mock/blob/1.0.x/docs/presets/localgov.md), including its paths and what it leaves out
- [Add your own endpoints](https://github.com/Decipher/decoupled-drupal-mock/blob/1.0.x/docs/extensions.md) with an extension
- [The other presets](https://github.com/Decipher/decoupled-drupal-mock#presets), and the engine they share
- [Druxt's examples](https://github.com/druxt/druxt-examples), which are built on them

## Licence

GPL-2.0-or-later, as Drupal and LocalGov Drupal are.
