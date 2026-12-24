---
'decoupled-drupal-mock': patch
---

Refuse a malformed filter as Drupal does. The short form with no value, such as `filter[title][operator]=IS NOT NULL`, answers 400, as does a `condition` with no `path`. Both matched before. The error for these and for an operator that is not allowed has Drupal's own text, and no `source`, which Drupal doesn't send.
