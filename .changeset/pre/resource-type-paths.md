---
'decoupled-drupal-mock': minor
---

Answer a resource type at the path Drupal serves it at, where that is not the type's name. A module can name a type and give it a path of its own, as Commerce API does: `product--physical` is at `/jsonapi/products/physical`, and `currency`, a type with no bundle in its name, is at `/jsonapi/currencies`. The engine reads each type's path from the recorded index, answers requests there, and writes the same path into the links and errors it builds. A type the index serves elsewhere is no longer answered at the path its name would make, which Drupal answers 404.
