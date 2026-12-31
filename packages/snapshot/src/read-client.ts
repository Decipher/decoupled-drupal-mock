// The PHP of the client a snapshot is read with, for `setup` and `teardown` to run through drush. It must not run it.
// `setup --print` shows the script to an operator, so it is written to be read.
import { createHash } from 'node:crypto'
import { takeOff } from './preferred-language.ts'
import { commandLine } from './version.ts'

/** The client on the site: the consumer a token is asked for with, and the scope that token has. `baseUrl` is the site's address. */
export interface ReadClient { baseUrl: string, clientId: string, scope: string }

/** What `setup` gives the client: the role its scope grants, and the account it acts as, by name. */
export interface Reader { role: string, user: string }

/** Why a script changed nothing. The command exits by it: the command's mistake, the site's fault or a guard. */
export interface Refusal { refused: 'mistake' | 'site' | 'guard', message: string }

/** What `setup`'s script prints. `created` is empty for a site that has the client. Without `keys` no token can be made. `warning` is there when the account is user 1. */
export interface SetUp { created: string[], account: string, keys: boolean, secret?: string, warning?: string }

/** What `teardown`'s script prints. `left` is what has the client's names and was made by somebody else. */
export interface TornDown { removed: string[], left: string[] }

/** A string as PHP writes one. */
const quoted = (value: string): string => `'${value.replace(/[\\']/g, '\\$&')}'`

/** The id Simple OAuth gives a scope of this name. */
const scopeId = (name: string): string => name.toLowerCase().replace(/[^a-z0-9_]/g, '_')

/**
 * The UUID `setup` gives what it creates. It is made from the name, so `teardown` knows it without a record of the run.
 * The forms for a scope and a consumer set no UUID of one's choosing, so one made by hand has another.
 */
const uuidOf = (kind: 'scope' | 'consumer', name: string): string => {
  const hash = createHash('sha256').update(`decoupled-drupal-mock-snapshot setup ${kind} ${name}`).digest('hex')
  // Version 8 is the one for a scheme of one's own.
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-8${hash.slice(13, 16)}-8${hash.slice(17, 20)}-${hash.slice(20, 32)}`
}

/** The lines both scripts start with. */
const names = ({ clientId, scope }: ReadClient): string => `
  $client_id = ${quoted(clientId)};
  $scope_name = ${quoted(scope)};
  $scope_id = ${quoted(scopeId(scope))};
  // What setup makes has these UUIDs. Anything else on the site is somebody else's.
  $consumer_uuid = ${quoted(uuidOf('consumer', clientId))};
  $scope_uuid = ${quoted(uuidOf('scope', scopeId(scope)))};
  $types = \\Drupal::entityTypeManager();`

/** Finds what setup made, and what others made with the same names. */
const FIND = `
  $scopes = $types->getStorage('oauth2_scope');
  $consumers = $types->getStorage('consumer');
  $scope = current($scopes->loadByProperties(['uuid' => $scope_uuid])) ?: NULL;
  $consumer = current($consumers->loadByProperties(['uuid' => $consumer_uuid])) ?: NULL;
  $foreign = [];
  if (($other = $scopes->load($scope_id)) && $other->uuid() !== $scope_uuid) $foreign[] = "the scope $scope_id";
  foreach ($consumers->loadByProperties(['client_id' => $client_id]) as $other) {
    if ($other->uuid() !== $consumer_uuid) $foreign[] = "the consumer $client_id";
  }`

/**
 * The address by which drush chooses the site.
 *
 * @param baseUrl - The site's address in the config.
 */
export const uriOf = (baseUrl: string): string => {
  const { origin, pathname } = new URL(baseUrl)
  return `${origin}${pathname}`.replace(/\/+$/, '')
}

/**
 * Stops a script on a site that is not provably the one at `baseUrl`. Drupal takes the default site of a multisite for a
 * host it does not know, and the site of `example.org` for `staging.example.org`. So the whole host has to be named.
 */
const checkSite = (baseUrl: string): string => {
  const { host, hostname, port, pathname } = new URL(baseUrl)
  const id = `${hostname.replace(/\.$/, '')}${pathname.replace(/\/+$/, '').replaceAll('/', '.')}`
  return `
  // Nothing is changed on another site than the one the config names. These are its names in the folder sites.
  $host = ${quoted(host)};
  $site_names = [${[...(port ? [`${port}.${id}`] : []), id].map(quoted).join(', ')}];
  $wrong = static fn (string $message): array => ['refused' => 'guard', 'message' => "$message Nothing was changed."];
  if (!\\Drupal::hasRequest() || \\Drupal::request()->getHttpHost() !== $host) return $wrong("Drush did not take the site at $host. Run it with " . ${quoted(`--uri=${uriOf(baseUrl)}`)} . '.');
  $trusted = \\Drupal\\Core\\Site\\Settings::get('trusted_host_patterns', []);
  if ($trusted && !array_filter($trusted, static fn (string $pattern): bool => (bool) preg_match('{' . $pattern . '}i', \\Drupal::request()->getHost()))) return $wrong("The site that drush runs does not answer at $host, by its trusted_host_patterns.");
  $folder = \\Drupal::root() . '/sites';
  $site_path = \\Drupal::getContainer()->getParameter('site.path');
  $sites = (static function (string $file): array {
    $sites = [];
    if (is_file($file)) include $file;
    return $sites;
  })("$folder/sites.php");
  $is_named = (bool) array_filter($site_names, static fn (string $name): bool => 'sites/' . ($sites[$name] ?? $name) === $site_path);
  // The default site can go without the name of its host, but only where there is no other.
  $entries = scandir($folder);
  $is_only = $site_path === 'sites/default' && $entries && !array_filter($entries, static fn (string $name): bool => $name !== 'default' && is_file("$folder/$name/settings.php"));
  if (!$is_named && !$is_only) return $wrong("No site of this Drupal is named for $host in full, and drush would use $site_path. If that is the right one, name its folder for " . end($site_names) . ' in sites/sites.php.');
`
}

/** Refuses an account that a site would answer in the account's own language. A recording stops at the first such answer. */
const refuseLanguage = (baseUrl: string): string => `  // A site that detects a language by the account answers it in that one, whatever the path asks for.
  $language = $account->getPreferredLangcode(FALSE);
  $by_account = array_filter(\\Drupal::config('language.types')->get('negotiation') ?: [], static fn (array $type): bool => isset($type['enabled']['language-user']));
  if ($language && $by_account && \\Drupal::languageManager()->isMultilingual()) return $refuse('mistake', "The account $user_name prefers the language $language, and the site detects a language by the account. It can then answer in $language whatever a path asks for, and a recording stops at that. Nothing was changed. Take the preferred language off with " . str_replace('<uid>', (string) $account->id(), ${quoted(`\`${takeOff(uriOf(baseUrl))}\``)}) . ' on the site, then run setup again.');`

/** A script that prints what its body returns, as JSON on one line. It does nothing on another site than the client's. */
const script = ({ baseUrl }: ReadClient, body: string): string => `print json_encode((static function (): array {${checkSite(baseUrl)}${body}
})(), JSON_THROW_ON_ERROR) . PHP_EOL;`

/**
 * The PHP that creates the client. It checks everything before it saves anything.
 *
 * @param client - The names of the client.
 * @param reader - The role and the account it reads as.
 * @returns The script. It makes the secret itself, so the script holds none, and saves nothing that is there already.
 */
export const setupScript = (client: ReadClient, { role, user }: Reader): string => script(client, `${names(client)}
  $role = ${quoted(role)};
  $user_name = ${quoted(user)};
  $refuse = static fn (string $why, string $message): array => ['refused' => $why, 'message' => $message];

  if (!$types->hasDefinition('consumer') || !$types->hasDefinition('oauth2_scope')) return $refuse('site', 'The site has no OAuth scopes and consumers. Enable Simple OAuth 6 and Consumers on it.');
  if ((\\Drupal::config('simple_oauth.settings')->get('scope_provider') ?? 'dynamic') !== 'dynamic') return $refuse('site', 'Simple OAuth reads its scopes from the code of the site, so one that is created has no effect. Set its scope provider to dynamic.');
  if (!$types->getStorage('user_role')->load($role)) return $refuse('mistake', "The site has no role $role. Name another with --role.");
${FIND}
  if ($foreign) return $refuse('guard', 'The site has ' . implode(' and ', $foreign) . ', which setup did not create. Nothing was changed. Name another client or scope in the config.');

  $users = $types->getStorage('user');
  $account = $consumer ? $consumer->get('user_id')->entity : (current($users->loadByProperties(['name' => $user_name])) ?: NULL);
  $reads = $account && $account->isActive() && $account->hasRole($role);

  // What is there must be as this script would make it.
  $changed = [];
  if ($scope && ($scope->id() !== $scope_id || $scope->get('granularity_configuration') !== ['role' => $role] || !$scope->isGrantTypeEnabled('client_credentials'))) $changed[] = 'the scope';
  if ($consumer && (!$reads || $account->getAccountName() !== $user_name || $consumer->get('client_id')->value !== $client_id || !$consumer->get('confidential')->value || array_column($consumer->get('grant_types')->getValue(), 'value') !== ['client_credentials'] || array_column($consumer->get('scopes')->getValue(), 'scope_id') !== [$scope_id])) $changed[] = 'the consumer';
  if ($changed) return $refuse('mistake', 'Setup created ' . implode(' and ', $changed) . ' before, with other options or changed since. Nothing was changed now. Run \`${commandLine('teardown')}\`, then setup again.');
  if (!$reads) return $refuse('mistake', "The account $user_name is not there, is blocked or lacks the role $role. Name another with --user.");
${refuseLanguage(client.baseUrl)}

  $made = ['created' => [], 'account' => $account->getAccountName()];
  if ((int) $account->id() === 1) $made['warning'] = "The account $user_name is user 1, whom Drupal lets do anything by default. The client works, but another account with the role $role is safer. For one, run \`${commandLine('teardown')}\`, then setup with --user.";
  $description = 'Reads the site for a snapshot. Created by the setup command of decoupled-drupal-mock-snapshot.';
  if (!$scope) {
    $scopes->create([
      'uuid' => $scope_uuid,
      'name' => $scope_name,
      'description' => $description,
      'grant_types' => ['client_credentials' => ['status' => TRUE, 'description' => $description]],
      'umbrella' => FALSE,
      'granularity_id' => 'role',
      'granularity_configuration' => ['role' => $role],
    ])->save();
    $made['created'][] = "the scope $scope_id, which grants the role $role";
  }
  if (!$consumer) {
    $secret = bin2hex(random_bytes(32));
    $consumers->create([
      'uuid' => $consumer_uuid,
      'client_id' => $client_id,
      'label' => $client_id,
      'description' => $description,
      'secret' => $secret,
      'confidential' => TRUE,
      'third_party' => FALSE,
      'grant_types' => ['client_credentials'],
      'scopes' => [['scope_id' => $scope_id]],
      'user_id' => $account->id(),
    ])->save();
    $made['created'][] = "the consumer $client_id, which acts as the account " . $account->getAccountName();
    $made['secret'] = $secret;
  }
  // Simple OAuth signs a token with a key pair, which stays the site's own affair.
  $files = \\Drupal::service('file_system');
  $made['keys'] = !array_filter(['private_key', 'public_key'], static function (string $key) use ($files): bool {
    $path = (string) \\Drupal::config('simple_oauth.settings')->get($key);
    return $path === '' || !file_exists($files->realpath($path) ?: $path);
  });
  return $made;`)

/**
 * The PHP that removes the client. Simple OAuth deletes the client's tokens with it.
 *
 * @param client - The names of the client.
 * @returns The script. It deletes only what has the UUIDs that `setup` gives, and nothing when another consumer uses the
 *   scope.
 */
export const teardownScript = (client: ReadClient): string => script(client, `${names(client)}
  // Without the modules nothing they held is left.
  if (!$types->hasDefinition('consumer') || !$types->hasDefinition('oauth2_scope')) return ['removed' => [], 'left' => []];
${FIND}
  if ($scope) {
    foreach (['scopes', 'authorization_code_scopes'] as $field) {
      foreach ($consumers->loadMultiple($consumers->getQuery()->accessCheck(FALSE)->condition("$field.scope_id", $scope->id())->execute()) as $other) {
        if ($other->uuid() !== $consumer_uuid) return ['refused' => 'guard', 'message' => 'The consumer ' . $other->get('client_id')->value . ' uses the scope ' . $scope->id() . ' too. Nothing was removed. Take the scope off that consumer first.'];
      }
    }
  }
  $removed = [];
  if ($consumer) {
    $removed[] = 'the consumer ' . $consumer->get('client_id')->value;
    $consumer->delete();
  }
  if ($scope) {
    $removed[] = 'the scope ' . $scope->id();
    $scope->delete();
  }
  return ['removed' => $removed, 'left' => $foreign];`)
