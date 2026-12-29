---
'decoupled-drupal-mock-snapshot': minor
---

Unpublished content is left out of a snapshot by default. Set `sanitize.unpublished` to `roles` to keep it, or answer yes when `init` asks. `record` and `record --plan` then warn that whoever gets the snapshot can read every draft in it. The report lists the permissions that the rules for unpublished content go by. A permission that a role holds, that no rule uses and that seems to be about unpublished content gets a warning.
