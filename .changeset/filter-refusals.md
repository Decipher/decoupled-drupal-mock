---
'decoupled-drupal-mock': patch
---

Refuse a malformed filter as Drupal does. The short form with no value, such as `filter[title][operator]=IS NOT NULL`, answers 400, as does a `condition` with no `path`. Both matched before. A filter with a value of its own is always the short form, whatever `condition` or `group` it also carries, and takes its group from `[condition][memberOf]`. A `[memberOf]` beside the value is ignored, as Drupal ignores it. The error for these and for an operator that is not allowed has Drupal's own text, and no `source`, which Drupal doesn't send.
