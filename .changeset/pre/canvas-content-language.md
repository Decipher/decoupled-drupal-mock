---
'decoupled-drupal-mock': patch
---

The Canvas content API answers in the language of the page it is asked for, as Canvas does. `/canvas/content-api?requestUri=/es/home` answers `content-language: es`, where it answered `en`, the language of the API's own unprefixed path. A page Canvas does not know is answered in its prefix's language too, and a prefix the site has no language for in the default language.
