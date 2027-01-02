---
'decoupled-drupal-mock-snapshot': minor
---

`pack` writes a package around a snapshot, which npm installs and the mock serves as it does a preset. `npx decoupled-drupal-mock-snapshot@alpha pack ./snapshot --name @acme/site-snapshot` writes it. The package is private unless `--registry` names a registry of your own, and a snapshot that is not sanitized is refused unless `--allow-unsanitized` is given.
