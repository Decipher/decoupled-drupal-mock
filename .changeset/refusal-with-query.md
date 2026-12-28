---
'decoupled-drupal-mock': patch
---

A resource that a visitor may not read gives Drupal's own refusal when the request has a query, such as `?include=`. Where the recorded refusal names the permission Drupal asks for, the answer names it too, as the same request without the query already did.
