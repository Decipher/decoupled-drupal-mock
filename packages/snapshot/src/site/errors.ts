/**
 * The failures a site causes. A `SiteError` is any of them. A `StopError` is one of the client's that stops a whole
 * build: a part that carries on past a failed request, as the files do, passes it on. No message of the client holds a
 * query string, a header or a body, as each may hold a token.
 */

/** A site that did not answer, or answered what a recording cannot be made from. */
export class SiteError extends Error {
  /** Whether the request ran out of the time it gets, and did not fail in another way. Only such an error has it. */
  declare timedOut?: true
}

/** A failure that stops the build, whichever request it came from. */
export class StopError extends SiteError {}

/** A request the read-only client refused. It never left. */
export class ReadOnlyError extends StopError {}

/** A 401 to a request sent with the build's token, which a renewal did not put right. */
export class TokenRefusedError extends StopError {
  /** What the operator can do about it. */
  readonly advice: string
  /** Why the site refused the token, in its own words, where it said. */
  readonly reason: string | undefined

  /**
   * Words the refusal.
   *
   * @param request - The request, by its method and path.
   * @param advice - What the operator can do about it.
   * @param loss - What the build would be without, where whoever asked knows.
   * @param reason - Why the site refused it, where it said.
   */
  constructor (request: string, advice: string, loss?: string, reason?: string) {
    super(`${request} answered 401 with the recording's token${loss ? `: ${loss}` : ''}. ${advice}`)
    this.advice = advice
    this.reason = reason
  }
}

/** A site that went on answering 429 or 503, or asked for a longer wait than the client gives it. */
export class SiteBusyError extends StopError {}

/** A site that a rule of the config says to spare from here on. */
export class StopRuleError extends StopError {}

/** The cap on a run's requests. It is met by plan, and says nothing against the site. */
export class RequestCapError extends StopError {}

/** A request to another host than the site's. It never left. */
export class OffSiteError extends StopError {}

/** A request as an error names it: its method and its path, without the query. */
export const nameOf = (method: string, url: string): string => `${method} ${new URL(url).pathname}`
