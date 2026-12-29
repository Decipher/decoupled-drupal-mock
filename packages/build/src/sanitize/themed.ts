// Knows an HTML page among the answers of a site, and has the page that takes its place. It keeps the status and the
// headers of the answer, which are all the mock is compared by there.
import type { Recorded } from 'decoupled-drupal-mock'

/** What stands for each page. It says nothing of the site, and is the same in every snapshot. */
export const FIXED_PAGE = '<!DOCTYPE html>\n<html lang="en"><head><title>Page left out</title></head><body><p>The site answered with a page here, which this snapshot does not have.</p></body></html>\n'

const isPage = ({ headers, body }: Recorded): boolean => typeof body === 'string' && body !== '' && (/^(text\/html|application\/xhtml)/i.test(headers['content-type'] ?? '') || /^\s*(<!doctype html|<html[\s>])/i.test(body))

/**
 * An answer with the fixed page in place of the site's own.
 *
 * @param answer - Any answer. One that is no page stays as it is.
 * @param replaced - Told when a page was replaced.
 */
export const withoutTheme = <T extends Recorded>(answer: T, replaced: () => void): T => {
  if (!isPage(answer)) return answer
  replaced()
  return { ...answer, body: FIXED_PAGE }
}
