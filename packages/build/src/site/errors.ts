/**
 * The failures of the client that stop a whole build. A part that carries on past a failed request, as the files do,
 * passes these on. No message holds a query string, a header or a body, as each may hold a token.
 */

/** A failure that stops the build, whichever request it came from. */
export class StopError extends Error {}

/** A request the read-only client refused. It never left. */
export class ReadOnlyError extends StopError {}

/** A request as an error names it: its method and its path, without the query. */
export const nameOf = (method: string, url: string): string => `${method} ${new URL(url).pathname}`
