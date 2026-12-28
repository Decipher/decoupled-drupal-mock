---
'decoupled-drupal-mock': minor
---

A signed-in account reads what Drupal lets it read. A build now signs in each account that its `accountAccess` names and records what it may read, down to the fields and the reason for each refusal. The mock then answers that account's collections, resources, includes, lookups and menus as the site does. An account that `accountAccess` does not name still reads everything in the preset, and so does every account of a preset recorded before this.
