#!/usr/bin/env bash
# Stands up the site the Open Social preset is built from, as docs/presets/opensocial.md describes it.
#
# Usage: presets/opensocial/site.sh <site directory> <port>
#
# Open Social's own project template at the release build.json names, on the core release it names, installed from its
# profile with the demo content its installer offers. Beside it are released modules only: the ones a decoupled site reads
# Drupal through. The content is Open Social's own, but for its pictures, its email addresses and the day its dates count
# from. The site serves on 127.0.0.1 at the port given, and writes the server's process id to server.pid in the site
# directory. The client the build reads with acts as the admin account, and its secret is
# DECOUPLED_DRUPAL_MOCK_CLIENT_SECRET.
#
# Open Social needs an empty MySQL or MariaDB database of its own. DECOUPLED_DRUPAL_MOCK_DB_URL names it, as
# mysql://user:password@127.0.0.1:3306/database.
set -euo pipefail

site=${1:?site directory}
port=${2:?port}
: "${DECOUPLED_DRUPAL_MOCK_CLIENT_SECRET:?set it to the secret the build reads with}"
: "${DECOUPLED_DRUPAL_MOCK_DB_URL:?set it to an empty MySQL or MariaDB database, as mysql://user:password@127.0.0.1:3306/database}"
here=$(cd "$(dirname "$0")" && pwd)
read_site() { BUILD_JSON="$here/build.json" node -p "require(process.env.BUILD_JSON).site.$1"; }
core=$(read_site core)
opensocial=$(read_site opensocial)
template=$(read_site template)
name=$(read_site name)
day=$(read_site day)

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
if [ -d "$site/html/sites/default" ]; then chmod u+w "$site/html/sites/default"; fi
rm -rf "$site"
composer create-project --no-install --no-interaction --no-progress --quiet "goalgorilla/social_template:$template" "$site"
touch "$site/$marker"
# The real path, so a rebuild through a link to the directory still finds the server that holds it.
site=$(cd "$site" && pwd -P)
cd "$site"

# Drupal 11.5 starts from a file that this plugin of Symfony's writes. Gin's toolbar is one Open Social enables and leaves
# out of its requirements.
composer config --no-plugins allow-plugins.symfony/runtime true
composer config --json extra.composer-exit-on-patch-failure true
composer require --no-update --no-interaction --quiet "goalgorilla/open_social:$opensocial" "drupal/core:$core" "drupal/core-composer-scaffold:$core" 'drush/drush:^13' 'drupal/gin_toolbar:^3.0' 'drupal/druxt:^1.3' 'drupal/decoupled_settings:^1.0@beta'
composer update --no-interaction --no-progress --quiet

# What of the demo can't be published, or changes with the day, is changed before the demo is installed.
demo=html/profiles/contrib/social/modules/custom/social_demo/content
php -d memory_limit=1G "$here/pictures.php" "$demo"/files/* html/profiles/contrib/social/modules/social_features/social_core/images/homepage-block.jpg
# The demo's dates count from the day it is installed. Counted from one day, they are the same in every build. Its email
# addresses are at the domains of its makers, and of others. Each keeps the name before the @, at example.com.
DAY="$day" DEMO="$demo/entity" node -e '
  const fs = require("node:fs");
  const { DAY: day, DEMO: demo } = process.env;
  let dates = 0;
  let addresses = 0;
  for (const file of fs.readdirSync(demo)) {
    const text = fs.readFileSync(`${demo}/${file}`, "utf8");
    fs.writeFileSync(`${demo}/${file}`, text
      .replace(/([+-]\d+) days?(?=\|\d)/g, (_whole, days) => { dates++; const date = new Date(`${day}T00:00:00Z`); date.setUTCDate(date.getUTCDate() + Number(days)); return date.toISOString().slice(0, 10); })
      .replace(/(^ *mail: *)(?:drupal_social\+)?([^@\s]+)@\S+/gm, (_whole, key, name) => { addresses++; return `${key}${name}@example.com`; }));
  }
  if (!dates || !addresses) throw new Error("No date or no email address was changed.");
  console.log(`${dates} dates counted from ${day}, ${addresses} email addresses changed.`);
'

# Open Social needs more memory to install than PHP allows by default.
drush() { php -d memory_limit=-1 vendor/bin/drush.php "$@"; }
# Any user of the machine can list a program's arguments, so Drush reads the database's password from the environment.
mkdir -p drush
# The demo content and the members' streams hold links, so Drush is told the site's address too.
printf 'options:\n  uri: "http://127.0.0.1:%s"\ncommand:\n  site:\n    install:\n      options:\n        db-url: ${env.DECOUPLED_DRUPAL_MOCK_DB_URL}\n' "$port" > drush/drush.yml
# Open Social keeps its members' files outside the docroot, and does not install without a place for them.
mkdir -p private
chmod u+w html/sites/default
cp html/sites/default/default.settings.php html/sites/default/settings.php
# PHP writes the path, so one with an apostrophe in it is still a string.
php -r 'printf("\n\$settings[\"file_private_path\"] = %s;\n", var_export($argv[1], TRUE));' "$site/private" >> html/sites/default/settings.php
# Nothing the site does sends an email.
printf "\$config['symfony_mailer.mailer_transport.sendmail']['plugin'] = 'null';\n" >> html/sites/default/settings.php
# The demo content is a choice in the profile's installer, which reads it from this argument.
drush site:install social social_module_configure_form.demo_content=1 --yes \
  --account-name=admin --account-pass="$(openssl rand -hex 12)" --account-mail=admin@example.com \
  --site-mail=admin@example.com --site-name="$name"
# Open Social fills its members' streams and their notifications when its scheduled tasks first run.
drush cron

# JSON:API names what it omits only in debug mode from the fix for SA-CORE-2026-020. The build reads the omissions to
# learn which resources take a place in a page without being served, and the oracle records the answers with them.
# The installer has left sites/default and its settings read-only, so they are made writable for the owner first.
chmod u+w html/sites/default html/sites/default/settings.php
printf 'parameters:\n  jsonapi.debug: true\nservices:\n  cache.backend.null:\n    class: Drupal\\Core\\Cache\\NullBackendFactory\n' > html/sites/default/services.yml
# The build asks the same paths as one account after another, so no whole answer is kept from one to the next.
for bin in page dynamic_page_cache render; do
  printf "\$settings['cache']['bins']['%s'] = 'cache.backend.null';\n" "$bin" >> html/sites/default/settings.php
done
drush cache:rebuild

drush pm:install --yes druxt
drush pm:install --yes simple_oauth consumers decoupled_settings
drush role:perm:add anonymous 'access druxt resources,read decoupled settings'
drush config:set --yes jsonapi.settings read_only 0
# The footer adds its logo to the site's files when it is first drawn, so it is drawn before they are read.
drush php-eval '\Drupal::service("plugin.manager.block")->createInstance("social_footer_powered_by_block")->build();'
drush php:script "$here/publish.php" -- "$day"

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
  // A crawl that reads as every account takes longer than an hour, and the build asks for one token.
  $consumer->set("access_token_expiration", 14400);
  $consumer->save();
'
drush cache:rebuild

# Drupal finds its plugins from the working directory, so the server runs in the docroot.
(cd html && exec php -d memory_limit=512M -S "127.0.0.1:$port" "$here/router.php" > "$site/server.log" 2>&1) &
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
