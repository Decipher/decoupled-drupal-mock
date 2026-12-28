/**
 * The failures of the client that stop a whole build. A part that carries on past a failed request, as the files do,
 * passes these on. No message holds a query string, a header or a body, as each may hold a token.
 */

/** A failure that stops the build, whichever request it came from. */
export class StopError extends Error {}

/** A request the read-only client refused. It never left. */
export class ReadOnlyError extends StopError {}

/** A 401 to a request sent with the build's token, which a renewal did not put right. */
export class TokenRefusedError extends StopError {
  /** What the operator can do about it. */
  readonly advice: string

  /**
   * Words the refusal.
   *
   * @param request - The request, by its method and path.
   * @param advice - What the operator can do about it.
   * @param loss - What the build would be without, where whoever asked knows.
   */
  constructor (request: string, advice: string, loss?: string) {
    super(`${request} answered 401 with the build's token${loss ? `: ${loss}` : ''}. ${advice}`)
    this.advice = advice
  }
}

/** A site that went on answering 429 or 503, or asked for a longer wait than the client gives it. */
export class SiteBusyError extends StopError {}

/** A request as an error names it: its method and its path, without the query. */
export const nameOf = (method: string, url: string): string => `${method} ${new URL(url).pathname}`
