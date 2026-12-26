---
'decoupled-drupal-mock': patch
---

Resolve a placeholder in a recorded write or an oracle request by any resource type name Drupal gives, with hyphens or with no bundle, such as `{product-variation--default:0}` and `{currency:0}`. Only a machine name with a bundle was read before, so any other placeholder reached the server as text.
