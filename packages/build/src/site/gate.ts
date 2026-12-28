/**
 * What a request passes before it leaves: the mode of the client. It sends nothing itself. The client gives it the
 * function that does.
 */

import { nameOf, ReadOnlyError } from './errors.ts'

export interface SendOptions {
  /** Takes a 503 that stays for the answer, after fewer tries, where the build would stop at it. */
  keepUnavailable?: boolean
}

/** A request on its way out. */
export interface Outgoing {
  method: string
  url: string
  init: RequestInit | undefined
  options: SendOptions
  /** Whether it is the client's own request for the build's token. */
  own: boolean
}

export interface GateOptions {
  readOnly: boolean
  /** Sends a request in its turn. */
  dispatch: (request: Outgoing) => Promise<Response>
}

export const READS = new Set(['GET', 'HEAD'])

export const methodOf = (init: RequestInit | undefined): string => (init?.method ?? 'GET').toUpperCase()

/** Sends a request, if it may leave, and gives the answer the client goes on with. */
export type Gate = (url: string, init: RequestInit | undefined, options?: SendOptions, own?: boolean) => Promise<Response>

/**
 * Makes the gate of one client.
 *
 * @param options - What it lets through, and what sends the rest.
 */
export const createGate = ({ readOnly, dispatch }: GateOptions): Gate => {
  /**
   * Stops a request the mode does not allow. The one POST a read-only client sends is its own token request. A POST to
   * that URL from anywhere else is refused, as it could sign an account in with its password.
   */
  const guard = (method: string, url: string): void => {
    if (!READS.has(method)) throw new ReadOnlyError(`${nameOf(method, url)} was refused before it was sent: this recording only reads the site.`)
  }

  // A refused request waits for nothing.
  return async (url, init, options = {}, own = false) => {
    const method = methodOf(init)
    if (readOnly && !own) guard(method, url)
    return dispatch({ method, url, init, options, own })
  }
}
