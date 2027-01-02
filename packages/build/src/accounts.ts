import type { Identities } from 'decoupled-drupal-mock'

/** A value as a PHP expression: JSON decoded into arrays, so a string, a list and a map all read as PHP writes them. */
export const php = (value: unknown): string => `json_decode('${JSON.stringify(value).replace(/\\/g, '\\\\').replace(/'/g, "\\'")}', TRUE)`

/**
 * The PHP that has an account in the Drupal as the preset signs it in, for drush to run before the crawl.
 *
 * @param account - The account.
 * @returns The script. It saves nothing for an account the site has already, with the same password and roles.
 */
export const accountScript = (account: Identities['accounts'][number]): string =>
  `$types = \\Drupal::entityTypeManager(); $users = $types->getStorage('user')->loadByProperties(['name' => ${php(account.name)}]); $user = reset($users) ?: $types->getStorage('user')->create(['name' => ${php(account.name)}, 'mail' => ${php(`${account.name}@example.com`)}, 'status' => 1]); $stale = $user->isNew(); ${account.password !== undefined ? `if (!\\Drupal::service('password')->check(${php(account.password)}, $user->getPassword() ?? '')) { $user->setPassword(${php(account.password)}); $stale = TRUE; }` : ''} foreach (array_diff(${php(account.roles || [])}, $user->getRoles()) as $role) { $user->addRole($role); $stale = TRUE; } if ($stale) $user->save(); print 'ok';`

/**
 * The PHP that has a consumer in the Drupal as the preset signs it in, with its scopes, for drush to run before the crawl.
 *
 * @param consumer - The consumer.
 * @returns The script. It saves the consumer and its scopes even where the site has them already.
 */
export const consumerScript = (consumer: Identities['consumers'][number]): string => {
  const scopes = Object.entries(consumer.scopes || {})
  return `use Drupal\\simple_oauth\\Entity\\Oauth2Scope; use Drupal\\simple_oauth\\Oauth2ScopeInterface;
      foreach (${php(scopes)} as [$id, $role]) { $scope = Oauth2Scope::load($id); if ($scope) { $scope->set('granularity_configuration', ['role' => $role]); $scope->save(); } else Oauth2Scope::create(['id' => $id, 'name' => $id, 'description' => $id, 'grant_types' => ['client_credentials' => ['status' => TRUE, 'description' => $id], 'password' => ['status' => TRUE, 'description' => $id], 'authorization_code' => ['status' => TRUE, 'description' => $id], 'refresh_token' => ['status' => TRUE, 'description' => $id]], 'umbrella' => FALSE, 'granularity_id' => Oauth2ScopeInterface::GRANULARITY_ROLE, 'granularity_configuration' => ['role' => $role]])->save(); }
      $types = \\Drupal::entityTypeManager(); $consumers = $types->getStorage('consumer')->loadByProperties(['client_id' => ${php(consumer.clientId)}]); $c = reset($consumers) ?: $types->getStorage('consumer')->create(['client_id' => ${php(consumer.clientId)}, 'label' => ${php(consumer.clientId)}]);
      ${consumer.secret !== undefined ? `$c->set('secret', ${php(consumer.secret)});` : ''} $c->set('confidential', ${consumer.confidential ? 'TRUE' : 'FALSE'}); $c->set('pkce', ${consumer.pkce ? 'TRUE' : 'FALSE'}); $c->set('grant_types', ${php(consumer.grants)}); $c->set('redirect', ${php(consumer.redirectUris || [])}); $c->set('scopes', array_map(fn($id) => ['scope_id' => $id], array_keys(${php(consumer.scopes || {})})));
      ${consumer.user ? `$users = $types->getStorage('user')->loadByProperties(['name' => ${php(consumer.user)}]); if ($u = reset($users)) $c->set('user_id', $u->id());` : ''} $c->save(); print 'ok';`
}
