---
'decoupled-drupal-mock': patch
---

The mock answers a filter or a sort by a field the reader does not see as Drupal does, where a recording asked. Drupal refuses a visitor who filters users by `mail`, and gives one who filters them by `name` an empty list. The mock said that such a field does not exist. A dump that holds no such answers, as every preset's today, is answered as before.

A visitor's filter for a missing value, `IS NULL`, no longer finds resources through a relationship to a type that no module lets a visitor filter. `IS NULL` and `IS NOT NULL` on a relationship itself, such as `uid`, are answered and not refused as incomplete.
