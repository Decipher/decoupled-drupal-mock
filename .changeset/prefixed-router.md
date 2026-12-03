---
'decoupled-drupal-mock': patch
'decoupled-drupal-mock-umami': patch
'decoupled-drupal-mock-dashi': patch
---

Decoupled Router answers under each language's prefix, as Decoupled Router 2.0.7 does on the recorded sites. In alpha.4 every lookup under a prefix was an HTML 404. Now a path the build recorded answers 200 in the prefix's language. On Umami `/es/router/translate-path?path=/recipes/borscht-con-costillas-de-cerdo` gives the Spanish recipe, and on Dashi `/es/router/translate-path?path=/recipes` gives the Spanish recipes page. A path the build has no record of gets Decoupled Router's JSON 404 under a prefix too.

The language comes from the router's own URL, never from `path`. Under its own language's prefix a path answers the same with that prefix or without it, so `/es/router/translate-path?path=/es/recipes` also gives the Spanish recipes page. On Umami the unprefixed `/router/translate-path?path=/es/recipes` gives the English recipes page, and `/en/router/translate-path?path=/es/recipes` is a 404.

A prefixed lookup never falls back to the unprefixed answer. An overlay recorded before alpha.5 holds only unprefixed lookups, so under a prefix the preset's stock answer applies, not the overlay's. Record the overlay again with the preset's current `oracle.txt` to cover the prefixed lookups.
