/**
 * Drupal's flood control, told apart from the site's own answer to a login. It reads an answer and stops the build on a
 * refusal. It sends no request, and never clears a site's `flood` table: only the person who owns the site may.
 */

import { SiteError } from '../site/errors.ts'

/**
 * What flood control answers in place of a login. Every one of them comes with a 403.
 *
 * `/user/login?_format=json`, in core/modules/user/src/Controller/UserAuthenticationController.php:
 * - "Access is blocked because of IP based flood prevention."
 * - "Too many failed login attempts from your IP address. This IP address is temporarily blocked.", which is given for an
 *   account's own limit.
 * - "There have been more than %s failed login attempts for this account. It is temporarily blocked. Try again later or
 *   request a new password.", which is given for that limit where `user.flood:uid_only` is on.
 *
 * The login form, in core/modules/user/src/Form/UserLoginForm.php: the last two, and "There has been more than one failed
 * login attempt for this account." where the limit is one.
 *
 * The password grant, in src/Repository/UserRepository.php of simple_oauth_password_grant. Simple OAuth 6 has none of its
 * own. Its messages are translated and its `error` is not, so that is what is matched: `flood_user_blocked` beside "There
 * has been more than one failed login attempt for this account.", and `flood_ip_blocked` beside "Too many failed login
 * attempts from your IP address."
 */
const REFUSALS = [
  /Access is blocked because of IP based flood prevention\./,
  /Too many failed login attempts from your IP address\./,
  /There ha(?:s|ve) been more than (?:one|\d+) failed login attempts? for this account\./,
  /\bflood_(?:user|ip)_blocked\b/,
]

/**
 * Stops the build when an answer is flood control's refusal, which says nothing about the request it answers.
 *
 * @param asked - What was asked, as the error names it.
 * @param status - The answer's status.
 * @param text - The answer's body, as text.
 * @throws {SiteError} When flood control refused the login.
 */
export const stopOnFlood = (asked: string, status: number, text: string): void => {
  if (status !== 403) return
  const refusal = REFUSALS.map((pattern) => pattern.exec(text)?.[0]).find(Boolean)
  if (!refusal) return
  throw new SiteError(`Drupal's flood control blocked ${asked}, after too many failed logins: "${refusal}" The recording stopped, as this is not the site's own answer. The block lasts up to six hours by default. On a throwaway site, empty the \`flood\` table to end it now.`)
}
