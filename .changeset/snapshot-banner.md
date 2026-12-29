---
'decoupled-drupal-mock': patch
---

`serve` says whether a snapshot of a site was sanitized, in the lines it prints at start. A snapshot that does not say so is called unsanitized, as it can hold the site's private data. A preset's lines are as before.

The package exports `omitsQuietly()`, which says whether a Drupal release has the fix for SA-CORE-2026-020. From that fix, JSON:API names the resources it leaves out only in debug mode.
