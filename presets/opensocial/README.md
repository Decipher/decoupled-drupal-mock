# decoupled-drupal-mock-opensocial

[![npm](https://img.shields.io/npm/v/decoupled-drupal-mock-opensocial/alpha)](https://www.npmjs.com/package/decoupled-drupal-mock-opensocial)
[![Licence: GPL-2.0-or-later](https://img.shields.io/badge/licence-GPL--2.0--or--later-blue.svg)](#licence)

Built by a human using an AI assistant. Much of the code and documentation was written with an AI coding assistant, directed and reviewed by its maintainer. The mock's answers are checked against answers recorded from a real Drupal. See [AI use](https://github.com/Decipher/decoupled-drupal-mock/blob/1.0.x/docs/ai-use.md).

[Open Social](https://www.drupal.org/project/social)'s demo community, recorded from a real install. Build and test a community's frontend on its groups, events, topics and posts, with no Drupal to run. Each of its members reads what Drupal lets them read.

![Open Social's demo community: a welcome banner over the public posts and the upcoming events](https://raw.githubusercontent.com/Decipher/decoupled-drupal-mock/1.0.x/docs/images/opensocial-wide.webp)

## Try it

```sh
npx decoupled-drupal-mock-opensocial@alpha --port 3011
```

Then point your frontend's Drupal URL at `http://127.0.0.1:3011`. In [Druxt](https://druxtjs.org), that is `druxt.baseUrl`. The command lists the addresses to start from.

## The site it holds

These are the recorded site's own pages, in Open Social's theme. The preset gives you their content, and your frontend draws them.

| A member's stream                                                                                                                                                                            | A group                                                                                                                                                  | An event                                                                                                                                                         |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ![Chris Hall's stream, with a box to post in and the events they are enrolled in](https://raw.githubusercontent.com/Decipher/decoupled-drupal-mock/1.0.x/docs/images/opensocial-stream.webp) | ![A group's page, with its members and topics](https://raw.githubusercontent.com/Decipher/decoupled-drupal-mock/1.0.x/docs/images/opensocial-group.webp) | ![An event's date and address, with a button to enrol](https://raw.githubusercontent.com/Decipher/decoupled-drupal-mock/1.0.x/docs/images/opensocial-event.webp) |

## Use it in a test

```sh
npm install --save-dev decoupled-drupal-mock@alpha decoupled-drupal-mock-opensocial@alpha
```

```js
import { createDrupal } from 'decoupled-drupal-mock';
import opensocial from 'decoupled-drupal-mock-opensocial';

const drupal = createDrupal(opensocial(), { baseUrl: 'https://drupal.test' });
const { access } = drupal.tokenFor('susanwilliams');
const topics = await drupal.fetch('https://drupal.test/jsonapi/node/topic?sort=title', {
  headers: { Authorization: `Bearer ${access}` },
});
```

This needs Node 18 or later. The [test runner guide](https://github.com/Decipher/decoupled-drupal-mock/blob/1.0.x/docs/test-runners.md) covers Jest, Vitest, Playwright and Cypress, and Node 16.

## What's in it

| Part     | What it holds                                                                                        |
| -------- | ---------------------------------------------------------------------------------------------------- |
| Content  | 12 events, 11 topics, 18 posts and 42 comments                                                       |
| Groups   | 5 groups, with 21 memberships                                                                        |
| Members  | 16 people with their profiles, 27 likes and 16 enrolments                                            |
| Activity | 331 entries of the members' streams and notifications                                                |
| Access   | What a visitor and each of 14 members may read of it all                                             |
| Language | English                                                                                              |
| APIs     | JSON:API, Decoupled Router, JSON:API Menu Items, JSON:API Views, Decoupled Settings and Simple OAuth |
| Site     | Open Social 17.0.0 on Drupal 11.5.1                                                                  |

Its answers are checked against answers recorded from the same Drupal site, as a visitor and as five of its members.

## Sign in

Each password is the same as its account's name. The demo has 14 accounts, and these four also have an OAuth client.

| Account         | Who it is                                |
| --------------- | ---------------------------------------- |
| `benflorez`     | Ben Flórez, a site manager               |
| `jannamiesner`  | Janna Miesner, a content manager         |
| `susanwilliams` | Susan Williams, a member of all 5 groups |
| `chrishall`     | Chris Hall, a member of 1 group          |

A visitor reads the public content alone.

## Learn more

- [The Open Social preset in detail](https://github.com/Decipher/decoupled-drupal-mock/blob/1.0.x/docs/presets/opensocial.md), including every account and what the preset leaves out
- [Add your own endpoints](https://github.com/Decipher/decoupled-drupal-mock/blob/1.0.x/docs/extensions.md) with an extension
- [The other presets](https://github.com/Decipher/decoupled-drupal-mock#presets), and the engine they share
- [Druxt's examples](https://github.com/druxt/druxt-examples), which are built on them

## Licence

GPL-2.0-or-later, as Drupal and Open Social are. Its pictures were drawn for this package, in place of the demo's photographs.
