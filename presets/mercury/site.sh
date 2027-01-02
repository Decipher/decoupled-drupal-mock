#!/usr/bin/env bash
# Stands up the site the Mercury preset is built from, as docs/presets/mercury.md describes it.
#
# Usage: presets/mercury/site.sh <site directory> <port>
#
# packages/snapshot/drupal-cms/site.sh does the work, from this directory's build.json and content.php.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
exec "$here/../../packages/snapshot/drupal-cms/site.sh" "$here" "$@"
