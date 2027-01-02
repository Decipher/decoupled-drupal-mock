#!/usr/bin/env bash
# Stands up the site the Haven preset is built from, as docs/presets/haven.md describes it.
#
# Usage: presets/dashi/site.sh <site directory> <port>
#
# packages/snapshot/drupal-cms/site.sh does the work, from this directory's build.json and content.php.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
exec "$here/../../packages/snapshot/drupal-cms/site.sh" "$here" "$@"
