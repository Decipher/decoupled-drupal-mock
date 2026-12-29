---
'decoupled-drupal-mock-snapshot': patch
---

`record` reads a site with several languages to its end when a list of one links its next page in another. Drupal caches a page of files once for every language, with the links it had first. So a site with more than 50 files stopped the recording, with a message that blamed the account's preferred language.
