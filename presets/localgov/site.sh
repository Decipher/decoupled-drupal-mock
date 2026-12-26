#!/usr/bin/env bash
# Stands up the site the LocalGov preset is built from, as docs/presets/localgov.md describes it.
#
# Usage: presets/localgov/site.sh <site directory> <port>
#
# LocalGov Drupal's own project template at the release build.json names, on the core release it names, installed from the
# localgov profile with LocalGov's demo module. Beside it are released modules only: the ones a decoupled site reads Drupal
# through. The content is LocalGov's own, but for what publish.php changes. The site serves on 127.0.0.1 at the port given,
# and writes the server's process id to server.pid in the site directory. The client the build reads with acts as the
# admin account, and its secret is DECOUPLED_DRUPAL_MOCK_CLIENT_SECRET.
#
# LocalGov's demo module does not install on SQLite, so the site needs an empty MySQL or MariaDB database of its own.
# DECOUPLED_DRUPAL_MOCK_DB_URL names it, as mysql://user:password@127.0.0.1:3306/database.
set -euo pipefail

site=${1:?site directory}
port=${2:?port}
: "${DECOUPLED_DRUPAL_MOCK_CLIENT_SECRET:?set it to the secret the build reads with}"
: "${DECOUPLED_DRUPAL_MOCK_DB_URL:?set it to an empty MySQL or MariaDB database, as mysql://user:password@127.0.0.1:3306/database}"
here=$(cd "$(dirname "$0")" && pwd)
read_site() { BUILD_JSON="$here/build.json" node -p "require(process.env.BUILD_JSON).site.$1"; }
core=$(read_site core)
localgov=$(read_site localgov)
template=$(read_site template)
name=$(read_site name)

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
# A site still being served may be one a crawl or a frontend reads. Its process id alone could be another program's by now.
if [ -f "$site/server.pid" ] && ps -o args= -p "$(cat "$site/server.pid")" 2> /dev/null | grep -qF "$here/router.php"; then
  echo "$site is still served, by process $(cat "$site/server.pid"). Stop it first, or name another directory." >&2
  exit 1
fi
# The install empties the database it is given, so one that holds anything is refused.
php -r '
  $u = parse_url(getenv("DECOUPLED_DRUPAL_MOCK_DB_URL"));
  $name = ltrim($u["path"] ?? "", "/");
  try {
    $db = new PDO("mysql:host={$u["host"]};port=" . ($u["port"] ?? 3306) . ";dbname=$name", rawurldecode($u["user"] ?? ""), rawurldecode($u["pass"] ?? ""));
  }
  catch (Throwable $e) {
    fwrite(STDERR, "The database did not answer: {$e->getMessage()}\n");
    exit(1);
  }
  if ($db->query("SHOW TABLES")->fetch()) {
    fwrite(STDERR, "The database $name is not empty. Name an empty one.\n");
    exit(1);
  }
'
# Drupal takes the write permission off sites/default once it is installed.
if [ -d "$site/web/sites/default" ]; then chmod u+w "$site/web/sites/default"; fi
rm -rf "$site"
composer create-project --no-install --no-interaction --no-progress --quiet "localgovdrupal/localgov-project:$template" "$site"
touch "$site/$marker"
# The real path, so a rebuild through a link to the directory still finds the server that holds it.
site=$(cd "$site" && pwd -P)
cd "$site"

# The template still names LocalGov's packages as they were before they moved to drupal.org, where the current releases are.
# Its Solr module and its tools for developers are left out, as the site uses neither.
node -e '
  const fs = require("node:fs");
  const composer = JSON.parse(fs.readFileSync("composer.json", "utf8"));
  delete composer["require-dev"];
  for (const name of Object.keys(composer.require)) if (name.startsWith("localgovdrupal/")) delete composer.require[name];
  const ignored = Object.entries(composer.extra["patches-ignore"]);
  composer.extra["patches-ignore"] = Object.fromEntries(ignored.map(([name, patches]) => [name.replace("localgovdrupal/", "drupal/"), patches]));
  fs.writeFileSync("composer.json", JSON.stringify(composer, null, 4));
'
# Drupal 11.5 starts from a file that this plugin of Symfony's writes.
composer config --no-plugins allow-plugins.symfony/runtime true
composer config --json extra.composer-exit-on-patch-failure true
composer require --no-update --no-interaction --quiet "drupal/localgov:$localgov" "drupal/core-recommended:$core" "drupal/core-composer-scaffold:$core" 'drush/drush:^13' 'drupal/druxt:^1.3' 'drupal/simple_oauth:^6.1' 'drupal/decoupled_settings:^1.0@beta'
composer update --no-interaction --no-progress --quiet

# LocalGov needs more memory to install than PHP allows by default.
drush() { php -d memory_limit=-1 vendor/bin/drush.php "$@"; }
# Any user of the machine can list a program's arguments, so Drush reads the database's password from the environment.
mkdir -p drush
printf 'command:\n  site:\n    install:\n      options:\n        db-url: ${env.DECOUPLED_DRUPAL_MOCK_DB_URL}\n' > drush/drush.yml
drush site:install localgov --yes \
  --account-name=admin --account-pass="$(openssl rand -hex 12)" --account-mail=admin@example.com \
  --site-mail=admin@example.com --site-name="$name"
drush pm:install --yes localgov_demo

# JSON:API names what it omits only in debug mode from the fix for SA-CORE-2026-020. The build reads the omissions to
# learn which resources take a place in a page without being served, and the oracle records the answers with them.
# The installer has left sites/default read-only, so it is made writable for the owner first.
chmod u+w web/sites/default
printf 'parameters:\n  jsonapi.debug: true\n' > web/sites/default/services.yml
drush cache:rebuild

drush pm:install --yes druxt
drush pm:install --yes simple_oauth consumers decoupled_settings
drush role:perm:add anonymous 'access druxt resources,read decoupled settings'
drush config:set --yes jsonapi.settings read_only 0
drush php:script "$here/publish.php"

# Simple OAuth signs with a keypair outside the docroot.
mkdir -p -m 700 keys
openssl genrsa -out keys/private.key 2048 2> /dev/null
openssl rsa -in keys/private.key -pubout -out keys/public.key 2> /dev/null
chmod 600 keys/private.key
drush config:set --yes simple_oauth.settings private_key "$site/keys/private.key"
drush config:set --yes simple_oauth.settings public_key "$site/keys/public.key"

# A token has only the roles its account has, and the install gives its first account none.
drush user:role:add localgov_admin admin

# The client the build reads everything with: the admin account, by a scope that gives LocalGov's administrator role.
drush php-eval '
  use Drupal\simple_oauth\Entity\Oauth2Scope;
  use Drupal\simple_oauth\Oauth2ScopeInterface;
  Oauth2Scope::load("build") ?: Oauth2Scope::create(["id" => "build", "name" => "build", "description" => "The preset build.", "grant_types" => ["client_credentials" => ["status" => TRUE, "description" => "The preset build."]], "umbrella" => FALSE, "granularity_id" => Oauth2ScopeInterface::GRANULARITY_ROLE, "granularity_configuration" => ["role" => "localgov_admin"]])->save();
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

# Drupal finds its plugins from the working directory, so the server runs in the docroot.
(cd web && exec php -d memory_limit=512M -S "127.0.0.1:$port" "$here/router.php" > "$site/server.log" 2>&1) &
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
