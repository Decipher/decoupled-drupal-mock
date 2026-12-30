---
'decoupled-drupal-mock-snapshot': patch
---

`record` and `record --plan` warn before anything is read when a rule of `sanitize.types` keeps a type with its drafts. The action `keep` does so even when `sanitize.unpublished` is `drop`, and only the report said it. The warning names the rules, and is for a site that is read as an administrator.
