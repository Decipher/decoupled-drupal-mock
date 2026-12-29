/**
 * Answers held whole in memory, so that a URL need not be asked for twice in one run. It sends nothing, and does not
 * decide which answers are worth holding.
 */

/** An answer with its whole body. */
export interface HeldAnswer { status: number, headers: Headers, body: ArrayBuffer }

/** The statuses whose answer has no body. A `Response` refuses even an empty one for them. */
const BODILESS = new Set([204, 205, 304])

/** Reads an answer to its end. */
export const hold = async (answer: Response): Promise<HeldAnswer> => ({ status: answer.status, headers: answer.headers, body: await answer.arrayBuffer() })

/** A held answer as the client gives it. Each call gives a new one, as a body is read once. */
export const responseOf = ({ status, headers, body }: HeldAnswer): Response => new Response(BODILESS.has(status) ? null : body, { status, headers })

/**
 * What tells one GET from another: its URL and who asks. The type asked for is no part of it, as Drupal does not go by it.
 *
 * @param url - The full URL.
 * @param init - The request.
 * @param asBuild - Whether it carries the build's token, which may be another one after a renewal.
 */
export const answerKey = (url: string, init: RequestInit | undefined, asBuild: boolean): string => {
  const headers = new Headers(init?.headers)
  return JSON.stringify([url, headers.get('cookie'), asBuild ? 'build' : headers.get('authorization')])
}
