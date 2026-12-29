// The PHP of the client a snapshot is read with, for `setup` and `teardown` to run through drush. It must not run it.
// `setup --print` shows the script to an operator, so it is written to be read.
import { createHash } from 'node:crypto'

/** The client on the site: the consumer a token is asked for with, and the scope that token has. */
export interface ReadClient { clientId: string, scope: string }

/** What `setup` gives the client: the role its scope grants, and the account it acts as, by name. */
export interface Reader { role: string, user?: string | undefined }

/** Why a script changed nothing. The command exits by it: the command's mistake, the site's fault or a guard. */
export interface Refusal { refused: 'mistake' | 'site' | 'guard', message: string }

/** What `setup`'s script prints. `created` is empty for a site that has the client. Without `keys` no token can be made. */
export interface SetUp { created: string[], account: string, keys: boolean, secret?: string }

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

/** A script that prints what its body returns, as JSON on one line. */
const script = (body: string): string => `print json_encode((static function (): array {${body}
})(), JSON_THROW_ON_ERROR) . PHP_EOL;`

/**
 * The PHP that creates the client. It checks everything before it saves anything.
 *
 * @param client - The names of the client.
 * @param reader - The role and the account it reads as.
 * @returns The script. It makes the secret itself, so the script holds none, and saves nothing that is there already.
 */
export const setupScript = (client: ReadClient, { role, user }: Reader): string => script(`${names(client)}
  $role = ${quoted(role)};
  // NULL takes the first active account that has the role.
  $user_name = ${user === undefined ? 'NULL' : quoted(user)};
  $refuse = static fn (string $why, string $message): array => ['refused' => $why, 'message' => $message];

  if (!$types->hasDefinition('consumer') || !$types->hasDefinition('oauth2_scope')) return $refuse('site', 'The site has no OAuth scopes and consumers. Enable Simple OAuth 6 and Consumers on it.');
  if ((\\Drupal::config('simple_oauth.settings')->get('scope_provider') ?? 'dynamic') !== 'dynamic') return $refuse('site', 'Simple OAuth reads its scopes from the code of the site, so one that is created has no effect. Set its scope provider to dynamic.');
  if (!$types->getStorage('user_role')->load($role)) return $refuse('mistake', "The site has no role $role. Name another with --role.");
${FIND}
  if ($foreign) return $refuse('guard', 'The site has ' . implode(' and ', $foreign) . ', which setup did not create. Nothing was changed. Name another client or scope in the config.');

  $users = $types->getStorage('user');
  if ($consumer) $account = $consumer->get('user_id')->entity;
  elseif ($user_name !== NULL) $account = current($users->loadByProperties(['name' => $user_name])) ?: NULL;
  else $account = $users->load(current($users->getQuery()->accessCheck(FALSE)->condition('status', 1)->condition('roles', $role)->sort('uid')->range(0, 1)->execute()) ?: 0);
  $reads = $account && $account->isActive() && $account->hasRole($role);

  // What is there must be as this script would make it.
  $changed = [];
  if ($scope && ($scope->id() !== $scope_id || $scope->get('granularity_configuration') !== ['role' => $role] || !$scope->isGrantTypeEnabled('client_credentials'))) $changed[] = 'the scope';
  if ($consumer && (!$reads || ($user_name !== NULL && $account->getAccountName() !== $user_name) || $consumer->get('client_id')->value !== $client_id || !$consumer->get('confidential')->value || array_column($consumer->get('grant_types')->getValue(), 'value') !== ['client_credentials'] || array_column($consumer->get('scopes')->getValue(), 'scope_id') !== [$scope_id])) $changed[] = 'the consumer';
  if ($changed) return $refuse('mistake', 'Setup created ' . implode(' and ', $changed) . ' before, with other options or changed since. Nothing was changed now. Run teardown, then setup again.');
  if (!$reads) return $refuse('mistake', $user_name === NULL ? "No active account has the role $role. Give it to one, or name another role with --role." : "The account $user_name is not there, is blocked or lacks the role $role. Name another with --user.");

  $made = ['created' => [], 'account' => $account->getAccountName()];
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
export const teardownScript = (client: ReadClient): string => script(`${names(client)}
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
