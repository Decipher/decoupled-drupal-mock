---
'decoupled-drupal-mock-snapshot': patch
---

`diff` no longer shows a reference as changed when it leads to the same thing in another install. It compares what a reference leads to and leaves out its links, which have the UUID and the revision of the resource. The number of a revision isn't a change any more. A type that is in the index and that the snapshot leaves out is named as one, and the JSON has it under `leftOut`.
