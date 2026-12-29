# The Open Social preset

The reference for [`decoupled-drupal-mock-opensocial`](../../presets/opensocial/README.md). Its files, such as `build.json` and `dump/`, are in `presets/opensocial/`. Commands run from the top of the repository.

Open Social's demo community as fixtures for `decoupled-drupal-mock`. [Open Social](https://www.drupal.org/project/social) is the Drupal distribution for community sites. It was recorded from release 17.0.0 on Drupal 11.5.1.

What a member reads here depends on who they are and which groups they belong to. The preset holds that for each of its 14 accounts, so a test can sign in as one and get the answers the site gives them.

```js
import { createDrupal } from 'decoupled-drupal-mock';
import opensocial from 'decoupled-drupal-mock-opensocial';

const drupal = createDrupal(opensocial(), { baseUrl: 'https://drupal.test' });
const { access } = drupal.tokenFor('susanwilliams');
const topics = await drupal.fetch('https://drupal.test/jsonapi/node/topic?sort=title', {
  headers: { Authorization: `Bearer ${access}` },
});
```

The package also serves itself over HTTP, with nothing installed first. It takes the same options as `decoupled-drupal-mock serve`:

```sh
npx decoupled-drupal-mock-opensocial@alpha --port 3011
```

npm installs the engine with it, as the preset's peer. Where npm skips peers, as with `legacy-peer-deps`, name the engine too:

```sh
npx -p decoupled-drupal-mock@alpha -p decoupled-drupal-mock-opensocial@alpha decoupled-drupal-mock-opensocial --port 3011
```

Point the frontend's Drupal URL at the server, here `http://127.0.0.1:3011`. Without `--port`, every preset listens on 3005, so give each its own port to run two at once. `start`, `status` and `stop` run it in the background, as for the [Umami preset](umami.md).

`drupal.fetch` needs Node 18's `Request` and `Response`. On Node 16, use the engine's axios entry point.

## What it answers

| Part of the site           | Types                                                                                      | How many |
| -------------------------- | ------------------------------------------------------------------------------------------ | -------- |
| Events and topics          | `node--event`, `node--topic`                                                               | 12, 11   |
| Posts                      | `post--post`, `post--photo`                                                                | 12, 6    |
| Comments                   | `comment--comment`, `comment--post_comment`                                                | 29, 13   |
| Groups                     | `group--flexible_group`                                                                    | 5        |
| Who and what is in a group | `group_content--flexible_group-group_membership`, `-group_node-event`, `-group_node-topic` | 21, 4, 8 |
| People                     | `user--user`, `profile--profile`                                                           | 16, 16   |
| Likes                      | `vote--like`                                                                               | 27       |
| Enrolments                 | `event_enrollment--event_enrollment`                                                       | 16       |
| Streams and notifications  | `activity--activity`                                                                       | 331      |

The table counts what the administrator reads. No account of the demo reads all of it.

It also answers the activity types, files, picture crops, menus, views, blocks, displays and fields. Decoupled Router resolves `/node/{id}`, and answers each account with its own refusals.

A topic or an event says who may see it in `field_content_visibility`: `public`, `community` or `group`. A post says so in `field_visibility`.

## Accounts and OAuth clients

The demo made these accounts itself. Each password is the same as the account's name. In a test, `tokenFor('susanwilliams')` returns a token for an account directly, without going through a grant.

The table counts what each account reads, as the site gave it.

| Account         | Who it is                        | Groups                                  | Topics and events | Posts | Group memberships and content | Activity |
| --------------- | -------------------------------- | --------------------------------------- | ----------------- | ----- | ----------------------------- | -------- |
| A visitor       |                                  |                                         | 8                 | 4     | 12                            | 75       |
| `benflorez`     | Ben Flórez, a site manager       | none                                    | 23                | 18    | 33                            | 265      |
| `jannamiesner`  | Janna Miesner, a content manager | none                                    | 23                | 18    | 33                            | 265      |
| `susanwilliams` | Susan Williams                   | EAA, school, topic, business, committee | 23                | 18    | 33                            | 201      |
| `paulharris`    | Paul Harris                      | EAA, school, business                   | 21                | 15    | 26                            | 180      |
| `michelleclark` | Michelle Clark                   | EAA, school, business                   | 21                | 15    | 26                            | 180      |
| `thomaswolf`    | Thomas Wolf                      | school, committee                       | 23                | 18    | 19                            | 173      |
| `petershaw`     | Peter Shaw                       | topic, committee                        | 23                | 18    | 19                            | 173      |
| `EAA_official`  | EAA_official                     | EAA, topic                              | 21                | 15    | 22                            | 172      |
| `alisonhendrix` | Alison Hendrix                   | EAA, topic                              | 21                | 15    | 22                            | 172      |
| `chrishall`     | Chris Hall                       | EAA                                     | 21                | 15    | 18                            | 164      |
| `robertandrews` | Robert Andrews                   | business                                | 21                | 15    | 16                            | 160      |
| `student_01`    | student_01                       | none                                    | 21                | 15    | 12                            | 152      |
| `shaunberkley`  | Shaun Berkley                    | none                                    | 21                | 15    | 12                            | 152      |
| `ironman`       | Tony Stark                       | none                                    | 21                | 15    | 12                            | 152      |

The groups are the Official Group Educational Assistance Association (EAA), the Local School Group Springfield (school), the Board of School Topic Group (topic), the Springfield local business collaboration (business) and the Springfield board committee (committee). Every member reads all five groups. The committee's own content is for its members, so only they and the managers read all 23 topics and events.

`benflorez` and `jannamiesner` also read the 16 event enrolments, which no other account does.

`admin` is the administrator, from the install. It has no password here and no OAuth client, so only `tokenFor('admin')` signs it in. Nobody recorded what it may read apart, so it reads everything. The demo also blocks an account, `darrenjohnson`, which can't sign in.

A member signs in as they would on the site, with a cookie:

```sh
curl -c cookies.txt -H 'Content-Type: application/json' \
  -d '{"name":"susanwilliams","pass":"susanwilliams"}' \
  'http://127.0.0.1:3011/user/login?_format=json'
```

Or with one of the OAuth clients that the recording added. Each client's secret is the same as its name:

| OAuth client                          | Grants             | Acts as         | Scope            |
| ------------------------------------- | ------------------ | --------------- | ---------------- |
| `decoupled-drupal-mock-susanwilliams` | Client credentials | `susanwilliams` | `verified`       |
| `decoupled-drupal-mock-chrishall`     | Client credentials | `chrishall`     | `verified`       |
| `decoupled-drupal-mock-benflorez`     | Client credentials | `benflorez`     | `sitemanager`    |
| `decoupled-drupal-mock-jannamiesner`  | Client credentials | `jannamiesner`  | `contentmanager` |

## What it doesn't answer

- **Some of what a community writes.** A member can create, change and delete a topic, an event or a comment, and is refused another member's. Posts, likes, enrolments, memberships, groups and profiles answer a write with a 405. What a test creates has none of the fields the site works out for itself, such as metatags or a comment's thread. It adds nothing to a stream.
- **A change of access.** Who may read each recorded thing is as it was on the site. A test that creates a membership does not open the group's content to the member.
- **A narrower token.** A token reads what its account reads, whatever its scope. On the site, a scope can hold fewer roles than its account has.
- **Search.** The site's search pages use Search API, which JSON:API doesn't serve here.
- **Vote results.** The recording leaves out `vote_result--vote_result` and `search_api_task--search_api_task`, which the site answers with a 500. Count the likes in `vote--like` instead.
- **Private pictures.** Open Social keeps its default profile picture in private files, which this package doesn't include. Its address in the content answers 404.

## The site it was recorded from

[Open Social's own project template](https://github.com/goalgorilla/social_template), with the demo content its installer offers. `site.sh` installs the release `build.json` names, and adds the modules a decoupled frontend reads Drupal through.

- **Druxt, Decoupled Settings and Simple OAuth are enabled.** They come from released versions. A visitor may `access druxt resources` and `read decoupled settings`, and JSON:API's read-only mode is off.
- **The pictures are drawings.** The demo's 38 photographs and the front page's one don't say who took them, or under which licence. `pictures.php` draws each one again, at its own size and under its own name. That includes the members' portraits. The drawings are part of this package, under its licence.
- **Email addresses are changed.** Each keeps the name before the `@`, at `example.com`.
- **Dates count from 28 December 2026.** The demo dates its events from the day it is installed. Counted from one day, they are the same in every recording. The events run from 6 December 2026 to 29 December 2027.
- **The scheduled tasks ran once.** They fill the members' streams and notifications. The site's mail is switched off.
- **Drupal's page caches are off.** The recorder asks for the same path as one account after another, and each answer has to be that account's own.

The rest of the demo's content is Open Social's own, with its fictional people and groups.

## Recording it again

`site.sh` stands up the site. Give it an empty MySQL or MariaDB database. The script refuses one that isn't empty.

```sh
export DECOUPLED_DRUPAL_MOCK_CLIENT_SECRET=$(openssl rand -hex 24)
export DECOUPLED_DRUPAL_MOCK_DB_URL=mysql://user:password@127.0.0.1:3306/opensocial
presets/opensocial/site.sh ../opensocial-site 8913
DECOUPLED_DRUPAL_MOCK_BASE_URL=http://127.0.0.1:8913 DECOUPLED_DRUPAL_MOCK_SITE=$PWD/../opensocial-site yarn crawl presets/opensocial/build.json
git fetch origin
yarn rebuild:summary origin/1.0.x
```

The recorder reads the whole site once for each account, so it takes most of an hour. Start each recording from a new site. The last thing it does is record the writes, and a comment leaves traces, such as a followed topic, after it is deleted. The last step prints what changed, as for the Umami preset.

## Published files and evidence

`dump/` is what the mock loads, and what this package publishes. `dump/manifest.json` names the Drupal core version of the site, the hash of every file, and the hash of every recording the tests replay. `dump/accounts.json.gz` holds what each account may read.

The rest is evidence, kept in the repository and not published. `oracle.txt` lists the requests that a recording sends to a real Drupal, as a visitor and as five of the members. `oracle/` stores Drupal's answers, which the engine's tests check against.
