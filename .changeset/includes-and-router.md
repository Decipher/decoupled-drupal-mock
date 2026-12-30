---
'decoupled-drupal-mock': patch
---

An `include` that names no relationship is a 400, in the words Drupal uses, with the names it would take. The mock answered 200 with nothing included, so a misspelled name passed a test and failed on a real Drupal. An empty list takes any `include`, as Drupal's does.

`/router/translate-path` reads the path alone. A request with another parameter, such as `_format=json`, was a 404. A recording of the whole query still comes first.
