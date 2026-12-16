#!/usr/bin/env bash
# Records one of these overlays again, from a fresh site of the Umami preset with the overlay's recipe applied.
#
# Usage: examples/overlays/record.sh <name> <site directory> <port>
#
# The site is built as presets/umami/site.sh builds the preset's, so set DECOUPLED_DRUPAL_MOCK_CLIENT_SECRET as it
# asks. A recipe's writes.json, when it has one, holds write scripts recorded with the site's answers.
set -euo pipefail

name=${1:?overlay name}
site=${2:?site directory}
port=${3:?port}
root=$(cd "$(dirname "$0")/../.." && pwd)
recipe="$root/examples/overlays/recipes/$name"
[ -f "$recipe/recipe.yml" ] || { echo "No recipe at $recipe." >&2; exit 1; }

"$root/presets/umami/site.sh" "$site" "$port"
site=$(cd "$site" && pwd)
# The site is only needed for this recording: stop its server however the script ends.
trap 'kill "$(cat "$site/server.pid")" 2> /dev/null || true' EXIT
(
  cd "$site"
  # A recipe's patches.json lists patches, by path from the recipe, that its modules need before they install.
  if [ -f "$recipe/patches.json" ]; then
    composer config --no-plugins allow-plugins.cweagans/composer-patches true
    composer require --no-interaction --no-progress --quiet cweagans/composer-patches:^1.7.3
    composer config --json extra.patches "$(node -e '
      const [file, dir] = process.argv.slice(1)
      const patches = require(file)
      for (const project of Object.values(patches)) {
        for (const [label, path] of Object.entries(project)) project[label] = require("path").resolve(dir, path)
      }
      console.log(JSON.stringify(patches))
    ' "$recipe/patches.json" "$recipe")"
  fi
  composer config "repositories.$name" '{"type": "path", "url": "'"$recipe"'", "options": {"symlink": false}}'
  composer require --no-interaction --no-progress --quiet "decoupled-drupal-mock/$name-recipe:@dev"
  vendor/bin/drush recipe "$site/recipes/$name-recipe" --yes
  vendor/bin/drush cache:rebuild
)

# The preset's configuration, written beside the site's build, with the recipe's write scripts and patches when it has
# them.
build="$site/build"
node -e '
  const [config, out, writes, patches] = process.argv.slice(1)
  const fs = require("fs")
  const options = require(config)
  options.out = out
  delete options.oracleOut
  if (fs.existsSync(writes)) options.writesFile = writes
  else delete options.writesFile
  // The overlay names the patches it was recorded with.
  if (fs.existsSync(patches)) options.patched = true
  console.log(JSON.stringify(options, null, 2))
' "$root/presets/umami/build.json" "$build" "$recipe/writes.json" "$recipe/patches.json" > "$site/build.json"
cd "$root"
DECOUPLED_DRUPAL_MOCK_BASE_URL="http://127.0.0.1:$port" DECOUPLED_DRUPAL_MOCK_SITE="$site" yarn crawl "$site/build.json"
yarn overlay presets/umami/dump "$build" "$name" examples/overlays
