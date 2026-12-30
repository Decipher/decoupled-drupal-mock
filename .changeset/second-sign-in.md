---
'decoupled-drupal-mock': patch
---

Signing in as one account after another works in the same browser. The session cookie had a name for each account, so the browser sent the ended session's cookie too, and the mock read that one. It has one name for the site now, as in Drupal, and a logout tells the browser to drop it.

`POST /user/logout?_format=json` needs the `logout_token` that the login gave, as `token` in the address. Without it the answer is Drupal's 403, and the session stays open.
