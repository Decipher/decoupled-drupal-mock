#!/usr/bin/env bash
# Stands up the site the Commerce preset is built from, as docs/presets/commerce.md describes it.
#
# Usage: presets/commerce/site.sh <site directory> <port>
#
# The Drupal of Druxt's Commerce demo, at the commit build.json names: its composer project, lock file and patches. The
# site is installed from the commerce_kickstart profile with Kickstart's own demo recipe, and without the demo's live
# layer of accounts, order events and cache purging. The site serves on 127.0.0.1 at the port given, from a SQLite
# database inside the site directory, and writes the server's process id to server.pid there. The client the build
# reads with acts as the admin account, and its secret is DECOUPLED_DRUPAL_MOCK_CLIENT_SECRET.
set -euo pipefail

site=${1:?site directory}
port=${2:?port}
: "${DECOUPLED_DRUPAL_MOCK_CLIENT_SECRET:?set it to the secret the build reads with}"
here=$(cd "$(dirname "$0")" && pwd)
read_site() { BUILD_JSON="$here/build.json" node -p "require(process.env.BUILD_JSON).site.$1"; }
repository=$(read_site repository)
commit=$(read_site commit)
name=$(read_site name)
slogan=$(read_site slogan)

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
# A site still being served may be one a crawl or a storefront reads. Its process id alone could be another program's by now.
if [ -f "$site/server.pid" ] && ps -o args= -p "$(cat "$site/server.pid")" 2> /dev/null | grep -qF "$(cd "$site" && pwd -P)/.devtools/router.php"; then
  echo "$site is still served, by process $(cat "$site/server.pid"). Stop it first, or name another directory." >&2
  exit 1
fi
# Drupal takes the write permission off sites/default once it is installed.
if [ -d "$site/web/sites/default" ]; then chmod u+w "$site/web/sites/default"; fi
rm -rf "$site"
mkdir -p "$site"
touch "$site/$marker"
# The real path, so a rebuild through a link to the directory still finds the server that holds it.
site=$(cd "$site" && pwd -P)
cd "$site"

# The demo's Drupal is one directory of its repository.
git init --quiet demo
git -C demo fetch --quiet --depth 1 "$repository" "$commit"
git -C demo archive FETCH_HEAD:drupal | tar -x
rm -rf demo
composer install --no-interaction --no-progress --quiet

# The demo's settings read this file for a database that is not its host's. Nothing else names a database, so an install
# that did not read it would stop instead of writing to another site.
cat > web/sites/default/settings.local.php << PHP
<?php
\$databases['default']['default'] = ['driver' => 'sqlite', 'database' => $(php -r 'var_export($argv[1]);' "$site/site.sqlite")];
\$settings['hash_salt'] = '$(openssl rand -hex 32)';
PHP
# JSON:API names what it omits only in debug mode from the fix for SA-CORE-2026-020. The build reads the omissions to
# learn which resources take a place in a page without being served, and the oracle records the answers with them.
printf 'parameters:\n  jsonapi.debug: true\n' > web/sites/default/services.local.yml

# Kickstart needs more memory to install than PHP allows by default.
drush() { php -d memory_limit=-1 vendor/bin/drush.php "$@"; }
database=$(drush status --field=db-name)
if [ "$database" != "$site/site.sqlite" ]; then
  echo "Drupal would install into $database, not $site/site.sqlite." >&2
  exit 1
fi
# The demo content is a choice in the profile's installer, which reads it from this argument.
drush site:install commerce_kickstart installer_recipes_form.demo=drupal/commerce_kickstart_demo --yes \
  --account-name=admin --account-pass="$(openssl rand -hex 12)" --account-mail=admin@example.com \
  --site-mail=admin@example.com --site-name="$name"
drush cache:rebuild

drush pm:install --yes druxt
drush pm:install --yes simple_oauth consumers decoupled_settings
# Commerce API gives Commerce's resource types the names and paths a storefront asks for.
drush pm:install --yes commerce_api
drush role:perm:add anonymous 'access druxt resources,read decoupled settings'
drush config:set --yes system.site slogan "$slogan"
drush config:set --yes jsonapi.settings read_only 0
drush php:script "$here/content.php"
# The demo's own split of the landing page: Centarro beside Druxt, with the testimonial as a band.
drush php:script "$site/.devtools/brand-split.php"
drush php:script "$here/photos.php"

# Simple OAuth signs with a keypair outside the docroot.
mkdir -p -m 700 keys
openssl genrsa -out keys/private.key 2048 2> /dev/null
openssl rsa -in keys/private.key -pubout -out keys/public.key 2> /dev/null
chmod 600 keys/private.key
drush config:set --yes simple_oauth.settings private_key "$site/keys/private.key"
drush config:set --yes simple_oauth.settings public_key "$site/keys/public.key"

# A token has only the roles its account has, and the install gives its first account none.
drush user:role:add administrator admin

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

# The demo's own router: it runs Drupal from the docroot, and serves a file whose name holds a space or a parenthesis,
# as most of Kickstart's product images do, which core's router answers 404. Its path is whole, as it changes directory.
php -d memory_limit=512M -S "127.0.0.1:$port" -t web "$site/.devtools/router.php" > "$site/server.log" 2>&1 &
server=$!
# Nothing else knows the server's process id until it is written down, so a script that ends before then stops the server.
trap 'kill "$server" 2> /dev/null || true; wait "$server" 2> /dev/null || true' EXIT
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
  exit 1
fi
echo "$server" > "$site/server.pid"
trap - EXIT
echo "serving $site on http://127.0.0.1:$port, process $server"
