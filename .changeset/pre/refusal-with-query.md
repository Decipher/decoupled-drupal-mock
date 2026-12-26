---
'decoupled-drupal-mock': patch
---

A resource that a visitor may not read gives Drupal's own refusal when the request has a query, such as `?include=`. It names the permission Drupal asks for, as the same request without the query already did.
