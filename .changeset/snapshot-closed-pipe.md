---
'decoupled-drupal-mock-snapshot': patch
---

A command no longer crashes when its output is closed early, as in `check ./snapshot | head -1`. The command goes on to its end without printing the rest, and has the exit code it would have had. `init` stops there, as nobody would see its questions.
