/** Answers held whole in memory, so that their size and the time they took are known. It sends nothing. */

/** An answer with its whole body. */
export interface HeldAnswer { status: number, headers: Headers, body: ArrayBuffer }

/** The statuses whose answer has no body. A `Response` refuses even an empty one for them. */
const BODILESS = new Set([204, 205, 304])

/** Reads an answer to its end. */
export const hold = async (answer: Response): Promise<HeldAnswer> => ({ status: answer.status, headers: answer.headers, body: await answer.arrayBuffer() })

/** A held answer as the client gives it. Each call gives a new one, as a body is read once. */
export const responseOf = ({ status, headers, body }: HeldAnswer): Response => new Response(BODILESS.has(status) ? null : body, { status, headers })
