// How to take the preferred language off the account a snapshot is read as. Drupal's form for an account cannot. It must
// not run anything.

/**
 * The command, for a site's own Composer project. `<uid>` stands for the id of the account.
 *
 * @param uri - The address by which drush chooses one of a multisite.
 */
export const takeOff = (uri: string): string => `vendor/bin/drush --uri='${uri.replaceAll("'", '%27')}' php:eval '\\Drupal\\user\\Entity\\User::load(<uid>)->set("preferred_langcode", "")->save();'`
