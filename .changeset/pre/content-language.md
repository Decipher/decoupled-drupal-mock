---
'decoupled-drupal-mock': patch
---

Every answer has a `content-language` header, as Drupal's `FinishResponseSubscriber` sends one. Drupal names the negotiated interface language there, which for a visitor is the language of the URL prefix, or the default language when there is none. The header follows the request's prefix, not the content, so an unprefixed router lookup for a Spanish path answers `content-language: en`. An encoded prefix such as `/%65s` counts as `/es`, because Drupal decodes the path before it reads the prefix. An extension's own answer gets the header too, and any `content-language` it sets is replaced. A client that reads the header on an unprefixed request now finds the site's default language. Under a prefix it names that prefix's language instead.
