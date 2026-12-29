---
'decoupled-drupal-mock': patch
---

A related route leaves out a paragraph when the reference names an older revision of it, for everyone but an administrator. Drupal loads the revision the reference names, and the mock answered with the current one. With JSON:API Node Preview installed, `include` does the same.

`/router/translate-path` answers for `/node/{id}`, `/user/{id}` and `/taxonomy/term/{id}` in Drupal's words: a 404 that names the parameter when there is no such entity, and a 403 when the reader may not view it.
