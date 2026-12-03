---
'decoupled-drupal-mock': minor
---

`listen` is exported from `decoupled-drupal-mock/jest` and `decoupled-drupal-mock/cypress` too, which are the same CommonJS entry. A CommonJS suite can serve over real HTTP from its own process. A suite that used `spawnMock` only to get a server, or an `import()` of `decoupled-drupal-mock/serve`, can call `listen` directly. An extension added with `use()` then runs in the test's process, so it can close over a test's own state, and a Jest spy works as one. With `rebase: true`, `listen(drupal, 0)` sets the engine's base URL to the port it bound. A suite can then make the engine first and listen second, with every link naming the server's own URL. The `Drupal` type gains `rebase(url)`, which sets the base URL by itself.
