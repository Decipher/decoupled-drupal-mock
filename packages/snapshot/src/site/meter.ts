/**
 * What a client's requests cost: how long each took, how much it brought and how often the client waited. It is told of
 * each by the client, and gives a few lines to print. It sends nothing and holds no answer.
 */

/** A request that is over. It has no status where no answer came. */
export interface Measured { family: string, ms: number, bytes: number, status: number | undefined }

export interface Meter {
  took: (request: Measured) => void
  /** Counts a wait, and whether it was for sending a request again. */
  waited: (ms: number, again: boolean) => void
  /** Counts a check of whether the site still answers. */
  checked: () => void
  /** Counts a request that was answered from this run. */
  repeated: () => void
  /** The summary, or nothing when no request was sent. */
  lines: () => string[]
}

const bytesOf = (bytes: number): string => {
  if (bytes < 1000) return `${bytes} B`
  return bytes < 1_000_000 ? `${(bytes / 1000).toFixed(1)} kB` : `${(bytes / 1_000_000).toFixed(1)} MB`
}

const secondsOf = (ms: number): string => `${(ms / 1000).toFixed(1)} s`

const medianOf = (values: number[]): number => {
  const sorted = [...values].sort((a, b) => a - b)
  const middle = sorted.length >> 1
  return sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2
}

/** Starts measuring one client. */
export const createMeter = (): Meter => {
  const times: number[] = []
  const classes = new Map<string, number>()
  const pauses = { count: 0, ms: 0 }
  const retries = { count: 0, ms: 0 }
  let bytes = 0
  let repeats = 0
  let checks = 0
  let slowest: Measured | undefined
  let largest: Measured | undefined
  return {
    took: (request) => {
      times.push(request.ms)
      bytes += request.bytes
      if (!slowest || request.ms > slowest.ms) slowest = request
      if (!largest || request.bytes > largest.bytes) largest = request
      const name = request.status === undefined ? 'no answer' : `${Math.floor(request.status / 100)}xx`
      classes.set(name, (classes.get(name) ?? 0) + 1)
    },
    waited: (ms, again) => {
      const waits = again ? retries : pauses
      waits.count++
      waits.ms += ms
    },
    checked: () => { checks++ },
    repeated: () => { repeats++ },
    lines: () => slowest && largest
      ? [
          `Requests in all: ${times.length}. Answers: ${[...classes].sort(([a], [b]) => a < b ? -1 : 1).map(([name, count]) => `${name} ${count}`).join(', ')}.`,
          `  Time: median ${Math.round(medianOf(times))} ms, slowest ${Math.round(slowest.ms)} ms (${slowest.family})`,
          `  Size: ${bytesOf(bytes)} in all, largest ${bytesOf(largest.bytes)} (${largest.family}), once decompressed`,
          `  Waits: ${pauses.count} between requests (${secondsOf(pauses.ms)}), ${retries.count} to send one again (${secondsOf(retries.ms)})`,
          ...(checks ? [`  Checks that the site still answers, after failures in a row: ${checks}`] : []),
          ...(repeats ? [`  Answered from this run, and not sent: ${repeats}`] : []),
        ]
      : [],
  }
}
