# decoupled-drupal-mock

**Built by a human using an AI assistant.** Much of the code and documentation in this project was written with an AI coding assistant, directed and reviewed by its maintainer. The mock's answers are checked against answers recorded from a real Drupal.

This package answers requests to Drupal's decoupled APIs, such as JSON:API, Decoupled Router, menus, Simple OAuth and Canvas Headless's content API, without a running Drupal site. The answers come from a preset, which is a recording of a real Drupal site: [`decoupled-drupal-mock-umami`](https://www.npmjs.com/package/decoupled-drupal-mock-umami), Drupal's demo site, [`decoupled-drupal-mock-commerce`](https://www.npmjs.com/package/decoupled-drupal-mock-commerce), Drupal Commerce Kickstart's demo store, or one of the Drupal CMS site templates recorded with Drupal Canvas, [`decoupled-drupal-mock-dashi`](https://www.npmjs.com/package/decoupled-drupal-mock-dashi), [`decoupled-drupal-mock-haven`](https://www.npmjs.com/package/decoupled-drupal-mock-haven) and [`decoupled-drupal-mock-mercury`](https://www.npmjs.com/package/decoupled-drupal-mock-mercury).

```sh
npm install --save-dev decoupled-drupal-mock@alpha decoupled-drupal-mock-umami@alpha
```

```ts
import { createDrupal } from 'decoupled-drupal-mock';
import umami from 'decoupled-drupal-mock-umami';

const drupal = createDrupal(umami(), { baseUrl: 'https://drupal.test' });
const response = await drupal.fetch('https://drupal.test/jsonapi/node/recipe?page[limit]=5');
```

To serve a preset over HTTP for a browser or an end-to-end suite, run its package's command, then point the frontend's Drupal URL at `http://127.0.0.1:3005`:

```sh
npx decoupled-drupal-mock-umami@alpha --port 3005
```

A script can run it in the background. `start` returns once the server answers, and `stop` ends it. `status` says whether one runs on the port. `--yes` stops npx asking before it downloads the package, a question that would hold up a script:

```sh
npx --yes decoupled-drupal-mock-umami@alpha start --port 3005
npx --yes decoupled-drupal-mock-umami@alpha status --port 3005
npx --yes decoupled-drupal-mock-umami@alpha stop --port 3005
```

The [repository](https://github.com/Decipher/decoupled-drupal-mock) documents how to use the mock from Jest, Vitest, Playwright and Cypress, as an HTTP server, and with extensions and overlays.

GPL-2.0-or-later.
