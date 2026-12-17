---
'decoupled-drupal-mock': patch
'decoupled-drupal-mock-umami': patch
---

A signed-in account is answered in its own language where the site ranks that above the URL prefix, as Umami does. Drupal translates configuration into the interface language and names it in `content-language`, while content keeps the language of the prefix. With the token of Umami's `editor`, who prefers English, `/es/jsonapi/field_config/field_config` labels a recipe's difficulty field Difficulty and answers `content-language: en`, and a recipe under `/es` is still in Spanish. A visitor, and an account with no language of its own, are answered in the prefix's language as before. The build records the site's interface detection order in the manifest's `negotiation`, and the Umami preset is rebuilt with it. A site whose `language-selected` method names a language records that too, and the engine answers in it when no method ranked above it decides. A dump built before it is answered in the prefix's language. Recorded scripts keep the `content-language` Drupal answered with too.
