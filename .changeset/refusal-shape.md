---
'decoupled-drupal-mock': patch
---

Several answers now match Drupal's:

- A 403 for one resource has Drupal's `source.pointer`, and its `via` link leaves out the query. A 403 for one of its relationships says that the relationship may not be viewed.
- A sorted list of a type that the reader may not filter is paged before what they may not read is left out.
- The answer to a `POST` or `PATCH` has the fields that `fields[...]` asks for, and its `self` link keeps the query. New content has its `working-copy` link.
- A signed-in account that changes something it may not read is refused with a 403, not a 404.
- `/oauth/userinfo` gives the account's display name as its `name`.
