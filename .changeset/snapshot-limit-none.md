---
'decoupled-drupal-mock-snapshot': patch
---

A limit on a type holds where the reader gets none of its resources, as with a visitor and path aliases. `record` read such a list to its end, as it counted the resources that it got. It now stops after as many places as the limit has, unless a page in the order of the ids has a resource. The run then says that later places can have some.

A type limited to its `newest` is also kept where the site gives the reader an empty list for the sort by creation time. `record` kept none of it when the site had more than the limit. It now keeps the first ones in the site's own order, and the run and the report say that the type could not be read newest first.
