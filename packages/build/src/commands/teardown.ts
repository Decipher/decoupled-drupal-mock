// The `teardown` command: removes the client that `setup` created, and nothing else.
// It must not start a process or send a request itself, and `record` must not reach it.
import type { Options } from '../args.ts'
import { teardownScript } from '../read-client.ts'
import type { TornDown } from '../read-client.ts'
import { runOnSite, targetOf } from './setup-shared.ts'
import type { SetupIo } from './setup-shared.ts'
import type { Environment } from './shared.ts'

/**
 * Runs `teardown [config]`.
 *
 * @param path - The config's file.
 * @param env - The environment its references are read from.
 * @param io - Where lines are printed, and what runs drush.
 * @param options - The options of the command line.
 */
export const teardownCommand = (path: string, env: Environment, io: SetupIo, options: Options): void => {
  const target = targetOf(path, env)
  const { removed, left } = runOnSite<TornDown>('teardown', target, options, io, teardownScript(target))
  for (const thing of removed) io.stdout(`Removed ${thing}.`)
  if (!removed.length) io.stdout('The site has nothing that `setup` created with these names. Nothing was removed.')
  for (const thing of left) io.stdout(`Left ${thing}, which \`setup\` did not create.`)
}
