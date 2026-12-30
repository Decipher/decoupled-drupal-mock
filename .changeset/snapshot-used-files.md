---
'decoupled-drupal-mock-snapshot': patch
---

`files.maxTotalBytes` takes the files that kept content uses before any other. A file that a kept resource refers to is one, and so is one of a media entity that it refers to. The files were taken in the order of the list before, so the pictures of kept pages could be missing.
