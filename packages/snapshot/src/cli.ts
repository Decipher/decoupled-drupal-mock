#!/usr/bin/env node
// The command: reads the command line, runs the command it names and gives the exit code.
// It must not start a process or send a request itself.
import { existsSync, realpathSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { AI_USE_LINE } from './ai-use.ts'
import { readArgs, USAGE, UsageError } from './args.ts'
import { authorCommand } from './commands/author.ts'
import type { AuthorIo } from './commands/author.ts'
import { checkCommand } from './commands/check.ts'
import { diffCommand } from './commands/diff.ts'
import { initCommand } from './commands/init.ts'
import { packCommand } from './commands/pack.ts'
import { allowClosed, printer } from './commands/progress.ts'
import type { InitIo } from './commands/init.ts'
import { recordCommand } from './commands/record.ts'
import { setupCommand } from './commands/setup.ts'
import type { Environment } from './commands/shared.ts'
import { teardownCommand } from './commands/teardown.ts'
import { verifyCommand } from './commands/verify.ts'
import { crawl } from './crawl.ts'
import { EXIT, failureOf } from './exit.ts'
import { drushRunner } from './site/drush.ts'
import { version } from './version.ts'
import { createPrompter } from './wizard/prompt.ts'

/** What the command needs from outside, so a test can replace it. */
export type Io = AuthorIo & InitIo

const run = async (argv: string[], env: Environment, io: Io): Promise<void> => {
  const asked = readArgs(argv, existsSync, !!io.prompter)
  if (asked.command === 'help') {
    io.stdout(USAGE)
    io.stdout(`\n${AI_USE_LINE}`)
  } else if (asked.command === 'version') {
    io.stdout(version())
    io.stdout(AI_USE_LINE)
  } else if (asked.command === 'init') await initCommand(asked.config, env, io)
  else if (asked.command === 'record') await recordCommand(asked.config, env, io, asked.options)
  else if (asked.command === 'check') checkCommand(asked.config, io, asked.options.has('--strict'))
  else if (asked.command === 'diff') diffCommand(asked.snapshots, io, asked.options)
  else if (asked.command === 'verify') verifyCommand(asked.config, io)
  else if (asked.command === 'pack') packCommand(asked.config, io, asked.options)
  else if (asked.command === 'setup') setupCommand(asked.config, env, io, asked.options)
  else if (asked.command === 'teardown') teardownCommand(asked.config, env, io, asked.options)
  else await authorCommand(asked.config, env, io, asked.options.has('--allow-production-writes'))
}

/**
 * Runs the command. `schema.json` at the root of the package lists the keys of a config, and each `${NAME}` in it is read from the
 * environment. A config with a problem stops the command before it asks the site anything, and so does an account it
 * reads as without a password. What the files it names hold may be found out later.
 *
 * @param argv - The arguments after the script's name.
 * @param env - The environment the config's references are read from.
 * @param io - Where lines are printed, and what runs drush and the crawl.
 * @returns The exit code, as `exit.ts` lists them. It never rejects: a failure is printed to standard error.
 */
export const main = async (argv: string[], env: Environment, io: Io): Promise<number> => {
  try {
    await run(argv, env, io)
    return EXIT.done
  } catch (err) {
    const { code, message } = failureOf(err)
    for (const line of message.split('\n')) io.stderr(line)
    if (err instanceof UsageError) io.stderr(`\n${USAGE}`)
    return code
  }
}

/* c8 ignore start */
// The package's bin is a link to this file, so the paths are compared with links resolved.
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [stdout, stderr] = [allowClosed(process.stdout), allowClosed(process.stderr)]
  const code = await main(process.argv.slice(2), process.env, { ...printer(stdout, stderr, process.env), drush: drushRunner, crawl, prompter: process.stdin.isTTY ? createPrompter(process.stdin, stdout) : undefined })
  if (code) process.exit(code)
}
/* c8 ignore stop */
