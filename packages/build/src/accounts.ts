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
