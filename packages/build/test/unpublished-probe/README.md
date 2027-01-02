# What Drupal answers for unpublished content

These are raw answers of two Drupal 11.5.1 sites. `../unpublished-rules.test.ts` holds the table in `src/sanitize/unpublished.ts` against them. Don't change an answer by hand. A new probe replaces them.

- **`with`** is an Umami site with Content Moderation. The type `article` has a workflow and `probe_plain` has none.
- **`without`** is a site of the standard profile without it.

## The files

`read.ts` reads them, and gives each answer as the site sent it. In `answers/`:

| File                           | What was asked                                                                                                               |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------- |
| `matrix-*`                     | Nodes, media, blocks and terms, by id, in lists, in includes and through references, as accounts with one or two permissions |
| `paging-*`                     | Lists of nodes in pages of 10, and on the `with` site a published node with a later draft                                    |
| `translations-with-moderation` | Nodes that are published in one language and unpublished in the other, with `jsonapi.debug` on                               |

`debug-on` and `debug-off` say how `jsonapi.debug` was set. `sites.json.gz` has the ids of the accounts and of the content.

Each account has `access content` and what its answers name in `permissions`. `acc_probe_9` can view any unpublished content, and `acc_probe_1` its own.

## What was changed

- The origin of each site is `https://drupal.invalid`.
- A resource that many answers have is in a file once. `read.ts` puts it back.
- The answers of accounts with a permission of a contributed module are left out, and so is what the scripts did for other questions.

The scripts in `scripts/` made the content and asked for it. They take the addresses from `PROBE_WITH` and `PROBE_WITHOUT`, and the password of the test accounts from `PROBE_PASSWORD`. The order is `setup.php`, `setup-extra.php`, `setup2.php` and `setup3.php`, then the probes.
