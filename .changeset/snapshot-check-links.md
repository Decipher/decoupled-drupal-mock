---
'decoupled-drupal-mock-snapshot': minor
---

`check` counts the links in content that lead to a local or private address, by host. A site that was built at one address and moved later often keeps such links in its texts, and nobody else can open them. It also names a host that a link has one of the site's own files at, as that is most likely an earlier address. Links to other websites get one count. None of this fails `--strict`.
