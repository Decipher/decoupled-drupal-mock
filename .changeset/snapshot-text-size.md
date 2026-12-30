---
'decoupled-drupal-mock-snapshot': patch
---

`record` stops at a type that has too much text for a snapshot as soon as it has read that much, and names the limit to set. It read the whole site before, and then failed with an error of Node's. A type can have 500 million characters in one language.
