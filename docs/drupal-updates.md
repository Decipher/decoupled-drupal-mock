# Checking a Drupal update

A Drupal update can change the API that your frontend reads, such as when a module renames a field. Record the site before and after the update, and `diff` says what changed.

## Before and after

Use a local or staging copy of the site. Give both recordings the same config apart from `out`, so that only the site differs.

1. Copy your [snapshot config](snapshot-guide.md) to `before.json` and `after.json`. Set `out` to `before` in the one and to `after` in the other.
2. Record the site:

   ```sh
   npx decoupled-drupal-mock-snapshot@alpha record before.json
   ```

3. Update Drupal as you always do, run the database updates and clear its caches.
4. Record it again:

   ```sh
   npx decoupled-drupal-mock-snapshot@alpha record after.json
   ```

5. Compare the two:

   ```sh
   npx decoupled-drupal-mock-snapshot@alpha diff before after --shape
   ```

`--shape` leaves out the content. This is the output for a site where an update replaced a field of the articles:

```text
## Shape

### Drupal

- Core: 11.5.1 to 11.5.2
- Updated modules: decoupled_router 2.0.6 to 2.1.0

### Fields

- `node--article`: added `field_teaser`. removed `field_summary`
```

The versions come from the config. Set `composerDir` to the folder with the site's `composer.lock` to have them read from there. Versions that you wrote in `drupal` by hand stay as they were until you change them.

## Following it up in your frontend

| In the output                                         | What to look at in the frontend                                                       |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------- |
| A field was removed                                   | Every use of it. A sparse fieldset or a filter that names it may now be refused       |
| A field was added                                     | Whether it is the new name of one that was removed. Your frontend works on without it |
| A field holds another kind of value                   | The code that parses it, and its type                                                 |
| A resource type was removed, or moved to another path | The requests for it, and every `include` that leads to it                             |
| What a visitor may read changed                       | Pages for visitors. A field or a list can now be missing without an error             |
| What Drupal answers a filter changed                  | Lists that filter or sort by that field                                               |
| A cache header changed                                | How long browsers and your CDN keep an answer                                         |
| A recorded request or route has another status        | The page that sends it                                                                |

[Comparing snapshots](comparing.md) has everything that `diff` looks at, and its output as JSON.

Then run your frontend's tests against the new snapshot. Serve `after` in place of `before`, with nothing else changed.

## In a pipeline

`--exit-code` makes `diff` exit with 1 when the shape changed. A new version of core or a module counts as a change too, so expect 1 after every update and read what else is listed.

A job that runs every week can compare the site with the last snapshot that you published. Both [CI recipes](handing-on.md#on-a-schedule) do that and publish the comparison. To have the run fail when the shape changed, add this as the last step of the recipe:

```sh
if [ -d previous ]; then
  npx --yes "decoupled-drupal-mock-snapshot@$TOOL_VERSION" diff previous/dump snapshot --shape --exit-code
fi
```

It runs after the new snapshot is published, so the next run compares with that one and passes again.
