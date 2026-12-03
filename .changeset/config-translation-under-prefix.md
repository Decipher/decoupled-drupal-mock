---
'decoupled-drupal-mock-umami': patch
---

The Umami preset answers configuration in the language of its prefix, as Drupal does for a visitor. On `/es` a recipe's difficulty field is labelled Dificultad, and blocks, menus, views and the other configuration types have their Spanish text too. The build read the site as an administrator who prefers English, and Umami translates configuration into an account's own language before its prefix. The site's administrator now has no preferred language, so its `preferred_langcode` is empty. When Drupal names the language of an answer and it isn't the one the build is reading, the build stops.
