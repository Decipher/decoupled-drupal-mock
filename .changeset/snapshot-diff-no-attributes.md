---
'decoupled-drupal-mock-snapshot': patch
---

`diff` no longer lists a resource as added or removed when it has only a type and an id, and no partner by UUID. Each install of a site makes the UUID afresh, so nothing pairs it. They are counted by type, with both numbers where those differ. `--exit-code` doesn't count them. The JSON has them under `withoutAttributes`.
