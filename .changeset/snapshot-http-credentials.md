---
'decoupled-drupal-mock-snapshot': minor
---

A client secret, a token or a password is no longer sent to a public `http://` address. The config is refused before the first request, unless it has `"allowHttpCredentials": true`. A name such as `staging.example.de` is now taken for production, as it can't be told from a domain registered below `example.de`. An option that takes no value is refused when it is given one, so `--allow-unsanitized=false` no longer turns it on.
