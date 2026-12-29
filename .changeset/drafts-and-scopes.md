---
'decoupled-drupal-mock': patch
---

A node created unpublished is read only by the people Drupal lets read it: its author with `view own unpublished content`, anyone with `view any unpublished content`, and an administrator. The mock gave it to every visitor. As on Drupal, a filtered list, or one sorted by anything but its number or UUID, leaves it out for a reader who has only `view any unpublished content`.

A token's scopes no longer give a user what their own roles do not. Simple OAuth allows a user's token what both the user and its scopes are allowed. A client credentials token still has what its scopes allow.

`/router/translate-path` answers 500 for an entity the reader may not view when the recorded site has the Druxt module, as Druxt 1.3.1 does. The refusal is a 403 without it.

A boolean sent as `0`, `"0"`, `1` or `"1"` is stored as Drupal stores it, `false` or `true`.
