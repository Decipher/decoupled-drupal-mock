// Prints the lines of a command, and how far a recording is. That goes to standard error, so what a script reads of
// standard output stays the same. On a terminal it is one line that is written over, and anywhere else a line for each
// type and each family once it is done. It decides nothing and gets no value of the site.
import type { Progress } from '../record/progress.ts'
import type { CommandIo } from './shared.ts'

/** The part of a stream that is used, so a test can replace it. */
export interface Stream { write: (text: string) => unknown, isTTY?: boolean | undefined, columns?: number | undefined }

/**
 * Lets a stream be closed by whatever reads it, as `head -1` does after one line. The lines after that go nowhere, and
 * the command goes on to its end. So a recording is still written, each session is still signed out, and the exit code
 * is the command's own. Any other error of the stream is thrown.
 *
 * @param stream - Standard output or standard error.
 * @returns The same stream.
 */
export const allowClosed = <T extends NodeJS.EventEmitter>(stream: T): T => {
  stream.on('error', (err: NodeJS.ErrnoException) => { if (err.code !== 'EPIPE') throw err })
  return stream
}

/** Goes to the start of the line and takes away what is on it. */
const CLEAR = '\r\u001B[K'

const resources = (count: number): string => `${count} resource${count === 1 ? '' : 's'}`

/**
 * Makes what prints the lines of a command.
 *
 * @param out - Standard output.
 * @param err - Standard error.
 * @param env - The environment. `CI` and a `TERM` of `dumb` turn the running line off.
 */
export const printer = (out: Stream, err: Stream, env: Record<string, string | undefined>): Pick<CommandIo, 'stdout' | 'stderr'> & { progress: Progress } => {
  const isLive = !!err.isTTY && !env.CI && env.TERM !== 'dumb'
  let isShown = false
  const show = (text: string): void => {
    // A line that wraps could not be taken away.
    err.write(`${CLEAR}${text.slice(0, (err.columns ?? 80) - 1)}`)
    isShown = true
  }
  const print = (stream: Stream) => (line: string): void => {
    if (isShown) err.write(CLEAR)
    isShown = false
    stream.write(`${line}\n`)
  }
  const tell = (text: string, isDone: boolean): void => {
    if (isLive) show(text)
    else if (isDone) print(err)(text)
  }
  return {
    stdout: print(out),
    stderr: print(err),
    progress: {
      type: (langcode, type, count, done) => tell(`${langcode} ${type}: ${resources(count)}`, done),
      family: (name, asked, total) => tell(`${name}: ${asked} of ${total}${isLive && asked < total ? `, ${total - asked} to go` : ''}`, asked === total),
    },
  }
}
