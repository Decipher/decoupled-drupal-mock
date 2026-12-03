---
'decoupled-drupal-mock-umami': patch
---

The Umami preset answers configuration in the language of its prefix, as Drupal does for a visitor. Under `/es` a recipe's difficulty field is labelled Dificultad, and blocks, menus, views and the other configuration types Umami translates have their Spanish text too. A snapshot of Spanish configuration changes, and English is as it was. The admin account's `preferred_langcode` is now empty under both prefixes.

alpha.4 recorded the Spanish configuration in English. Umami's interface language negotiation ranks the account's preferred language above the URL prefix, and Drupal applies configuration translations in the interface language. The build read the site as the admin account, which preferred English.
