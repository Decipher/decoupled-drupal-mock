---
'decoupled-drupal-mock': patch
'decoupled-drupal-mock-umami': patch
'decoupled-drupal-mock-dashi': patch
---

Decoupled Router answers under each language's prefix, as Decoupled Router 2.0.7 does on the recorded sites. In alpha.4 every lookup under a prefix was an HTML 404. Now a path the build recorded answers 200 in the prefix's language. On Umami `/es/router/translate-path?path=/recipes/borscht-con-costillas-de-cerdo` gives the Spanish recipe, and on Dashi `/es/router/translate-path?path=/recipes` gives the Spanish recipes page. A path the build has no record of gets Decoupled Router's JSON 404 under a prefix too.

The language comes from the router's own URL, never from `path`. Decoupled Router drops any language's prefix from `path` and resolves the rest in the router's language. So on Umami `/es/router/translate-path?path=/es/recipes` gives the Spanish recipes page, while `/router/translate-path?path=/es/recipes` and `/en/router/translate-path?path=/es/recipes` give the English one. A Spanish alias asked under `/en`, such as `path=/es/recipes/borscht-con-costillas-de-cerdo`, is a 404, because no English page has that alias.

A prefixed lookup never falls back to the unprefixed answer. An overlay recorded before alpha.5 holds only unprefixed lookups, so under a prefix the preset's stock answer applies, not the overlay's. Record the overlay again with the preset's current `oracle.txt` to cover the prefixed lookups.
