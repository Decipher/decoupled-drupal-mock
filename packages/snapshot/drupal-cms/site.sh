#!/usr/bin/env bash
# Stands up the site a Drupal CMS preset is built from, as that preset's page in docs/presets/ describes it.
#
# Usage: packages/snapshot/drupal-cms/site.sh <preset directory> <site directory> <port>
#
# Each Drupal CMS preset has its own site.sh, which runs this with its own directory. The preset's build.json names the
# Drupal CMS release and the site template, under `site`. This installs Drupal CMS at that release from the template,
# then applies the recipe and the content beside this script, then the preset's own content.php if it has one. The
# site serves on 127.0.0.1 at the port given, from a SQLite database inside the site directory, and writes the
# server's process id to server.pid there. The client the build reads with acts as the admin account, and its secret
# is DECOUPLED_DRUPAL_MOCK_CLIENT_SECRET.
set -euo pipefail

preset=$(cd "${1:?preset directory}" && pwd)
site=${2:?site directory}
port=${3:?port}
: "${DECOUPLED_DRUPAL_MOCK_CLIENT_SECRET:?set it to the secret the build reads with}"
here=$(cd "$(dirname "$0")" && pwd)
read_site() { BUILD_JSON="$preset/build.json" node -p "require(process.env.BUILD_JSON).site.$1"; }
cms=$(read_site cms)
template=$(read_site template)
version=$(read_site version)
name=$(read_site name)
# Packages the template needs at a stability the root package must accept for it, such as a beta.
mapfile -t also < <(BUILD_JSON="$preset/build.json" node -e 'for (const p of require(process.env.BUILD_JSON).site.require ?? []) console.log(p)')

# A server already on the port would answer the crawl in this site's place.
if (exec 3<> "/dev/tcp/127.0.0.1/$port") 2> /dev/null; then
  echo "Something already listens on 127.0.0.1:$port. Stop it, or pick another port." >&2
  exit 1
fi
# Only a directory this script built before is removed, by the marker it leaves, so a mistyped path deletes nothing else.
marker=.decoupled-drupal-mock-site
if [ -e "$site" ] && [ -n "$(ls -A "$site")" ] && [ ! -f "$site/$marker" ]; then
  echo "$site holds something other than a site this script built. Name an empty or new directory." >&2
  exit 1
fi
# Drupal's installer leaves sites/default read-only, which stops anyone but root removing the files in it.
if [ -d "$site/web/sites" ]; then chmod -R u+w "$site/web/sites"; fi
rm -rf "$site"
composer create-project --no-interaction --no-progress --quiet "drupal/cms:$cms" "$site"
touch "$site/$marker"
site=$(cd "$site" && pwd)
cd "$site"
# A copy, not a link, so the site holds the recipe it was built with.
composer config repositories.drupal-cms '{"type": "path", "url": "'"$here/recipe"'", "options": {"symlink": false}}'
# Only the root package may accept a beta, and the recipe pins one.
composer require --no-interaction --no-progress --quiet --with-all-dependencies "drupal/$template:$version" "${also[@]}" \
  decoupled-drupal-mock/drupal-cms-recipe:@dev drupal/decoupled_settings:1.0.0-beta2@beta

# Drupal CMS needs more memory to install than PHP allows by default.
drush() { php -d memory_limit=-1 vendor/bin/drush.php "$@"; }
drush site:install "$site/recipes/$template" --yes --db-url="sqlite://localhost/$site/site.sqlite" \
  --account-name=admin --account-pass="$(openssl rand -hex 12)" --site-name="$name"
drush recipe "$site/recipes/drupal-cms-recipe" --yes

# JSON:API names what it omits only in debug mode from the fix for SA-CORE-2026-020. The build reads the omissions to
# learn which resources take a place in a page without being served, and the oracle records the answers with them.
# The installer has left sites/default read-only, so it is made writable for the owner first.
chmod u+w web/sites/default
printf 'parameters:\n  jsonapi.debug: true\n' > web/sites/default/services.yml
drush cache:rebuild
# SEO Checklist's permission callback throws inside Canvas Headless's preview permission check, so every request with a
# preview token answers 500 while it is installed.
drush pm:uninstall --yes seo_checklist checklistapi
drush php:script "$here/content.php"
if [ -f "$preset/content.php" ]; then
  drush php:script "$preset/content.php"
fi

# Simple OAuth signs with a keypair outside the docroot.
mkdir -p -m 700 keys
openssl genrsa -out keys/private.key 2048 2> /dev/null
openssl rsa -in keys/private.key -pubout -out keys/public.key 2> /dev/null
chmod 600 keys/private.key
drush config:set --yes simple_oauth.settings private_key "$site/keys/private.key"
drush config:set --yes simple_oauth.settings public_key "$site/keys/public.key"

# The client the build reads everything with: the admin account, by a scope that gives the administrator role.
drush php-eval '
  use Drupal\simple_oauth\Entity\Oauth2Scope;
  use Drupal\simple_oauth\Oauth2ScopeInterface;
  Oauth2Scope::load("build") ?: Oauth2Scope::create(["id" => "build", "name" => "build", "description" => "The preset build.", "grant_types" => ["client_credentials" => ["status" => TRUE, "description" => "The preset build."]], "umbrella" => FALSE, "granularity_id" => Oauth2ScopeInterface::GRANULARITY_ROLE, "granularity_configuration" => ["role" => "administrator"]])->save();
  $storage = \Drupal::entityTypeManager()->getStorage("consumer");
  $found = $storage->loadByProperties(["client_id" => "build"]);
  $consumer = reset($found) ?: $storage->create(["client_id" => "build", "label" => "build"]);
  $consumer->set("secret", getenv("DECOUPLED_DRUPAL_MOCK_CLIENT_SECRET"));
  $consumer->set("confidential", TRUE);
  $consumer->set("grant_types", ["client_credentials"]);
  $consumer->set("scopes", [["scope_id" => "build"]]);
  $consumer->set("user_id", 1);
  // A crawl takes longer than the default five minutes, and the build asks for one token.
  $consumer->set("access_token_expiration", 3600);
  $consumer->save();
'
drush cache:rebuild

# From the docroot: the namespaces plugin discovery reads are relative to it.
(cd web && exec php -d memory_limit=512M -S "127.0.0.1:$port" -t . .ht.router.php) > "$site/server.log" 2>&1 &
server=$!
# The install takes minutes, and something else may have taken the port meanwhile. Another listener would answer a
# connection too, so the server's own log line says the port is its own. PHP writes it only once the bind succeeds.
started="Development Server (http://127.0.0.1:$port) started"
for _ in $(seq 50); do
  kill -0 "$server" 2> /dev/null || break
  grep -qF "$started" "$site/server.log" && break
  sleep 0.2
done
if ! kill -0 "$server" 2> /dev/null || ! grep -qF "$started" "$site/server.log"; then
  echo "The server did not start on 127.0.0.1:$port. $site/server.log says why." >&2
  # A server that runs but does not answer would keep the port, and nothing else knows its process id.
  kill "$server" 2> /dev/null || true
  wait "$server" 2> /dev/null || true
  exit 1
fi
echo "$server" > "$site/server.pid"
echo "serving $site on http://127.0.0.1:$port, process $server"
