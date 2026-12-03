#!/usr/bin/env node
import { fileURLToPath } from 'node:url'
import { runCommand } from './serve-command.js'

/**
 * `decoupled-drupal-mock serve <preset> [options]`: an HTTP server over a preset, named in short (`umami`), by its
 * package (`decoupled-drupal-mock-umami`) or by its build directory, as the backend for any frontend pointed at its
 * URL. `serveCommand` says what each option does. `start` runs the same server in the background and returns once it
 * answers, and `status` and `stop` find it again by its port. `daemonCommand` says how. `--help` prints the usage.
 */
await runCommand(process.argv.slice(2), 'decoupled-drupal-mock', fileURLToPath(import.meta.url))
