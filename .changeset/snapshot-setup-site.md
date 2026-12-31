---
'decoupled-drupal-mock-snapshot': patch
---

`setup` and `teardown` give drush the address of the site in the config, and refuse when drush would change another site. In a multisite without a `--uri` they changed the default site. The folder of the site has to be named for the host, or be mapped to it in `sites/sites.php`. A default site that has no other beside it needs neither.
