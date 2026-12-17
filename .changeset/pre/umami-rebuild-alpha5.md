---
'decoupled-drupal-mock-umami': patch
---

The Umami preset is rebuilt from its site for this release's other changes. Every UUID is as alpha.4 had it, so an overlay made against alpha.4's dump still names entities the preset has. The `changed` and `access` times of the admin, editor, author and reader accounts move, and so do the `login` times of the author and the reader. The English filter formats and content language settings come back in a new order. Umami still answers `page[offset]` on every type, because it has no Drupal Canvas.
