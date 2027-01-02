---
'decoupled-drupal-mock-snapshot': patch
---

`record` causes far fewer errors in the log of a site. It tried a filter on every field, and Drupal fails at some of them, such as `path.alias`. A recording could cause a few hundred. It now tries one of a kind, and the snapshot has what the site said to that one for the others. It also stops trying filters on a type once three have failed in one way. The run ends with how many failed.
