/**
 * Says why a command that `spawnSync` ran did not end well. One that did not start, or that a signal stopped, has no exit code.
 *
 * @param result - What `spawnSync` gave, with its output as text.
 * @returns The reason and what the command printed on standard error, or nothing where it ended well.
 */
export const failureOf = ({ status, signal, error, stderr }) => {
  if (status === 0) return undefined
  const reason = error?.message ?? (signal ? `stopped by ${signal}` : `exit code ${status}`)
  return [reason, stderr].filter(Boolean).join('\n')
}
