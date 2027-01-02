#!/usr/bin/env bash
# Stands up a throwaway Drupal site with generated content, to measure a recording of it. docs/scale.md has its shape.
#
# Usage: SCALE_DB_URL=mysql://user:password@127.0.0.1/name scripts/scale/site.sh <nodes> <site directory> <port>
#
# The database has to exist and be empty. The site serves on 127.0.0.1 with PHP's own server, and writes the server's
# process id to server.pid in the site directory. The account `recorder` is an administrator, for `setup --user=recorder`.
set -euo pipefail

nodes=${1:?number of nodes}
site=${2:?site directory}
port=${3:?port}
: "${SCALE_DB_URL:?set it to the URL of an empty database}"
here=$(cd "$(dirname "$0")" && pwd)

# A server already on the port would answer the recording in this site's place.
if (exec 3<> "/dev/tcp/127.0.0.1/$port") 2> /dev/null; then
  echo "Something already listens on 127.0.0.1:$port. Stop it, or pick another port." >&2
  exit 1
fi
if [ -e "$site" ] && [ -n "$(ls -A "$site")" ]; then
  echo "$site is not empty. Name an empty or new directory." >&2
  exit 1
fi

composer create-project --no-interaction --no-progress --quiet drupal/recommended-project:11.5.1 "$site"
site=$(cd "$site" && pwd)
cd "$site"
composer require --no-interaction --no-progress --quiet 'drush/drush:^13' drupal/decoupled_router:2.1.0 \
  drupal/jsonapi_menu_items:1.2.9 drupal/jsonapi_views:1.2.0 drupal/simple_oauth:6.1.5 drupal/consumers:1.24.0

# Any user of the machine can list a program's arguments, so Drush reads the database's password from the environment.
mkdir -p drush
# shellcheck disable=SC2016
printf 'command:\n  site:\n    install:\n      options:\n        db-url: ${env.SCALE_DB_URL}\n' > drush/drush.yml
drush() { php -d memory_limit=-1 -d pcov.enabled=0 vendor/bin/drush.php "$@"; }
drush site:install standard --yes --account-pass="$(openssl rand -hex 12)" --account-mail=admin@example.com \
  --site-mail=admin@example.com --site-name="Scale $nodes"
drush pm:install --yes jsonapi jsonapi_menu_items jsonapi_views decoupled_router simple_oauth media \
  language content_translation datetime

# Simple OAuth signs with a keypair outside the docroot.
mkdir -p -m 700 keys
openssl genrsa -out keys/private.key 2048 2> /dev/null
openssl rsa -in keys/private.key -pubout -out keys/public.key 2> /dev/null
chmod 600 keys/private.key
drush config:set --yes simple_oauth.settings private_key "$site/keys/private.key"
drush config:set --yes simple_oauth.settings public_key "$site/keys/public.key"

# The model in one process and the content in another, as entity types keep their fields for as long as a process runs.
drush php:script "$here/content.php" -- model
drush php:script "$here/content.php" -- content "$nodes"
drush cache:rebuild

# Without an opcode cache each answer takes several times as long, which no real site has.
php=(php -d memory_limit=512M -d pcov.enabled=0)
if [ -e "$(php -r 'echo ini_get("extension_dir");')/opcache.so" ] && ! php -m | grep -qi opcache; then php+=(-d zend_extension=opcache); fi
php+=(-d opcache.enable=1 -d opcache.memory_consumption=256 -d opcache.max_accelerated_files=30000)
# From the docroot: the namespaces plugin discovery reads are relative to it.
(cd web && exec setsid "${php[@]}" -S "127.0.0.1:$port" -t . .ht.router.php) > /dev/null 2> "$site/server.log" < /dev/null &
server=$!
for _ in $(seq 50); do
  kill -0 "$server" 2> /dev/null || break
  if (exec 3<> "/dev/tcp/127.0.0.1/$port") 2> /dev/null; then break; fi
  sleep 0.2
done
if ! kill -0 "$server" 2> /dev/null || ! (exec 3<> "/dev/tcp/127.0.0.1/$port") 2> /dev/null; then
  echo "The server did not start on 127.0.0.1:$port. $site/server.log says why." >&2
  exit 1
fi
echo "$server" > "$site/server.pid"
echo "serving $site on http://127.0.0.1:$port, process $server"
