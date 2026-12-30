---
'decoupled-drupal-mock': patch
---

A list keeps the places of what Drupal leaves out without a word. Since the fix for SA-CORE-2026-020, a page can hold fewer resources than its limit, or none, and still have a next page. A recording of a site that names no omissions can now say where those places are: `gaps` for the list in its own order, and `gapsById` for a sort by number.

A list that failed on the recorded site fails in the mock for any query, with the site's own error.
