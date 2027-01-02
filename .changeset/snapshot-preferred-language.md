---
'decoupled-drupal-mock-snapshot': patch
---

`setup` refuses an account with a preferred language when the site has several languages and detects one by the account. Drupal can answer such an account in its own language whatever the path asks for, which stops a recording. The message has the command that takes the language off, and so does the one of `record` when it is answered in another language.
