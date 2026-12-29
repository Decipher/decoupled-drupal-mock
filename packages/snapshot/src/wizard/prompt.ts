// Asks one question on a terminal and gives the line that answers it. It is the only user of `node:readline`.
// It writes no escape sequence, so what it writes reads well in a log and by a screen reader.
import { createInterface } from 'node:readline/promises'
import { Writable } from 'node:stream'
import type { Readable } from 'node:stream'
import { ConfigError } from '../exit.ts'

/** What asks the questions, so a test can answer them. */
export interface Prompter {
  /** Writes the question and gives the answer, without its line break. */
  ask: (question: string) => Promise<string>
  /** The same for a secret, which is not shown as it is typed. */
  askSecret: (question: string) => Promise<string>
}

/** Takes what `readline` writes of a secret, and keeps none of it. */
const nowhere = (): Writable => new Writable({ write: (_chunk, _encoding, done) => { done() } })

const ended = (): ConfigError => new ConfigError('The input ended, so `init` stopped.')

const closed = (): ConfigError => new ConfigError('The output was closed, so `init` stopped.')

/**
 * Makes a prompter. It stops when its output fails, as nobody would see the question it waits at.
 *
 * @param input - Where the answers come from.
 * @param output - Where the questions go.
 */
export const createPrompter = (input: Readable, output: NodeJS.WritableStream): Prompter => {
  let isClosed = false
  /** Stops the question that is open. */
  let stop = (): void => undefined
  output.on('error', () => {
    isClosed = true
    stop()
  })
  // As long as `terminal` is off the terminal itself shows what is typed, and `readline` moves no cursor. With it on
  // `readline` takes that over, so what it shows can be thrown away.
  const askOn = async (question: string, secret: boolean): Promise<string> => {
    // Nothing says so again once it has.
    if (input.readableEnded) throw ended()
    if (isClosed) throw closed()
    output.write(question)
    const lines = createInterface({ input, output: secret ? nowhere() : undefined, terminal: secret, historySize: 0 })
    try {
      return await new Promise<string>((resolve, reject) => {
        // A question that is open when the input ends is never answered.
        lines.once('close', () => { reject(ended()) })
        stop = () => { reject(closed()) }
        lines.once('line', resolve)
      })
    } finally {
      lines.close()
      if (secret) output.write('\n')
    }
  }
  return { ask: (question) => askOn(question, false), askSecret: (question) => askOn(question, true) }
}
