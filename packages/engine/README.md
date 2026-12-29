# decoupled-drupal-mock

[![npm](https://img.shields.io/npm/v/decoupled-drupal-mock/alpha)](https://www.npmjs.com/package/decoupled-drupal-mock)
[![Licence: GPL-2.0-or-later](https://img.shields.io/badge/licence-GPL--2.0--or--later-blue.svg)](#licence)

Built by a human using an AI assistant. Much of the code and documentation was written with an AI coding assistant, directed and reviewed by its maintainer. The mock's answers are checked against answers recorded from a real Drupal. See [AI use](https://github.com/Decipher/decoupled-drupal-mock/blob/1.0.x/docs/ai-use.md).

Build and test a decoupled frontend without a Drupal site to run. This package answers requests to JSON:API, Decoupled Router, menus, Simple OAuth and Canvas Headless as a real Drupal does, from a recording of one.

It works with any client of those APIs. It was built for [Druxt](https://druxtjs.org), the decoupled Drupal and Nuxt framework.

## Try it

Serve a preset, then point your frontend's Drupal URL at `http://127.0.0.1:3005`:

```sh
npx decoupled-drupal-mock-umami@alpha --port 3005
```

## Presets

Each preset is a recording of one real Drupal site. The pictures are of its [Druxt example](https://github.com/druxt/druxt-examples), a frontend that runs on the recording. Open Social's is still being built.

<!-- One small table for each preset, so that they wrap on a phone. The captions
     have the same number of lines, so that the rows line up, and no line is
     wider than its picture, so that the tables are one width. -->

<table align="left">
  <tr>
    <td>
      <a href="https://www.npmjs.com/package/decoupled-drupal-mock-umami"><img width="246" src="https://raw.githubusercontent.com/druxt/druxt-example-umami/1.0.x/docs/poster.webp" alt="The Umami front page: recipe cards under the magazine's name"></a><br>
      <strong><a href="https://www.npmjs.com/package/decoupled-drupal-mock-umami">Umami</a></strong><br>
      Drupal's food magazine,<br>
      in English and Spanish<br>
      <a href="https://stackblitz.com/github/druxt/druxt-example-umami/tree/1.0.x">Open in StackBlitz</a> · <a href="https://umami.demo.druxtjs.org">Live site</a>
    </td>
  </tr>
</table>

<table align="left">
  <tr>
    <td>
      <a href="https://www.npmjs.com/package/decoupled-drupal-mock-commerce"><img width="246" src="https://raw.githubusercontent.com/druxt/druxt-example-commerce/1.0.x/docs/poster.webp" alt="The shop's front page: its welcome banner under a search box"></a><br>
      <strong><a href="https://www.npmjs.com/package/decoupled-drupal-mock-commerce">Commerce</a></strong><br>
      Commerce Kickstart's store:<br>
      31 products and a blog<br>
      <a href="https://stackblitz.com/github/druxt/druxt-example-commerce/tree/1.0.x">Open in StackBlitz</a> · <a href="https://commerce.demo.druxtjs.org">Live site</a>
    </td>
  </tr>
</table>

<table align="left">
  <tr>
    <td>
      <a href="https://www.npmjs.com/package/decoupled-drupal-mock-localgov"><img width="246" src="https://raw.githubusercontent.com/druxt/druxt-example-localgov/1.0.x/docs/poster.webp" alt="The council's front page, with a welcome heading above a photo of a lake"></a><br>
      <strong><a href="https://www.npmjs.com/package/decoupled-drupal-mock-localgov">LocalGov</a></strong><br>
      LocalGov's demo council:<br>
      its services and guides<br>
      <a href="https://github.com/druxt/druxt-example-localgov">Druxt example</a>
    </td>
  </tr>
</table>

<table align="left">
  <tr>
    <td>
      <a href="https://www.npmjs.com/package/decoupled-drupal-mock-opensocial"><img width="246" src="https://raw.githubusercontent.com/Decipher/decoupled-drupal-mock/1.0.x/docs/images/opensocial.webp" alt="A member's front page: their profile beside posts and events"></a><br>
      <strong><a href="https://www.npmjs.com/package/decoupled-drupal-mock-opensocial">Open Social</a></strong><br>
      A community of 14 members,<br>
      with groups and events<br>
      <a href="https://github.com/Decipher/decoupled-drupal-mock/blob/1.0.x/docs/presets/opensocial.md">What it holds</a>
    </td>
  </tr>
</table>

<table align="left">
  <tr>
    <td>
      <a href="https://www.npmjs.com/package/decoupled-drupal-mock-haven"><img width="246" src="https://raw.githubusercontent.com/druxt/druxt-example-haven/1.0.x/docs/poster.webp" alt="The Haven front page, with a rainforest behind its headline"></a><br>
      <strong><a href="https://www.npmjs.com/package/decoupled-drupal-mock-haven">Haven</a></strong><br>
      A climate non-profit,<br>
      in Drupal CMS and Canvas<br>
      <a href="https://stackblitz.com/github/druxt/druxt-example-haven/tree/1.0.x?file=DEMO.md">Open in StackBlitz</a>
    </td>
  </tr>
</table>

<table align="left">
  <tr>
    <td>
      <a href="https://www.npmjs.com/package/decoupled-drupal-mock-mercury"><img width="246" src="https://raw.githubusercontent.com/druxt/druxt-example-mercury/1.0.x/docs/poster.webp" alt="The Mercury front page, with a white headline on deep blue"></a><br>
      <strong><a href="https://www.npmjs.com/package/decoupled-drupal-mock-mercury">Mercury</a></strong><br>
      Drupal CMS's components,<br>
      in Drupal Canvas<br>
      <a href="https://stackblitz.com/github/druxt/druxt-example-mercury/tree/1.0.x?file=DEMO.md">Open in StackBlitz</a>
    </td>
  </tr>
</table>

<table align="left">
  <tr>
    <td>
      <a href="https://www.npmjs.com/package/decoupled-drupal-mock-dashi"><img width="246" src="https://raw.githubusercontent.com/druxt/druxt-example-dashi/1.0.x/docs/poster.webp" alt="The Dashi front page: a featured pasta bake recipe"></a><br>
      <strong><a href="https://www.npmjs.com/package/decoupled-drupal-mock-dashi">Dashi</a></strong><br>
      Drupal CMS's food magazine,<br>
      in English and Spanish<br>
      <a href="https://stackblitz.com/github/druxt/druxt-example-dashi/tree/1.0.x?file=DEMO.md">Open in StackBlitz</a>
    </td>
  </tr>
</table>

<br clear="all">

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
- [Record your own site](https://github.com/Decipher/decoupled-drupal-mock/blob/1.0.x/docs/snapshot-guide.md) into a snapshot, and serve that
- [The full guide](https://github.com/Decipher/decoupled-drupal-mock#readme): the HTTP server and its options, writes and sign-in

## Licence

GPL-2.0-or-later.
