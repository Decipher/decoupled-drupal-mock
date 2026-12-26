---
'decoupled-drupal-mock': patch
---

Decoupled Router's lookup finds a path whose escapes were encoded again for the query, as Drupal does: `/router/translate-path?path=%2Fes%2Ftags%2Fcocci%25C3%25B3n` answers as `path=%2Fes%2Ftags%2Fcocci%C3%B3n` does. It was a 404, so a client that sends a page's path as its URL has it could not open a page with an accent in its alias.

The lookup also leaves out a query or fragment in the path, as Drupal does: `path=%2Fblog%3Fpage%3D1` finds `/blog`. It was a 404, so the second page of a listing could not be opened by its address.
