---
'decoupled-drupal-mock-snapshot': minor
---

A new package records your own Drupal site into a snapshot that the mock serves. It only reads the site, and leaves out or replaces personal values before it writes a file. `npx decoupled-drupal-mock-snapshot@alpha init` asks about the site and writes a config, and `record` makes the snapshot. `diff` says what changed between two snapshots, `verify` replays a snapshot's recorded requests, and `check` looks for personal values that are left. It needs Node 20.
