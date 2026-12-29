#!/usr/bin/env node

// Runs a command with dev-infra (see startDevInfra), and exits with its code.
//
//   with-dev-infra psql -c 'select 1;'

import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { constants } from 'node:os'
import { startDevInfra } from '../src/dev-infra.ts'

const [command, ...args] = process.argv.slice(2)
if (!command) {
  console.error('Usage: with-dev-infra <command> [...args]')
  process.exit(2)
}

// Ctrl-C reaches the command too, in the same process group: let it exit,
// then clean up.
process.on('SIGINT', () => {})

using infra = await startDevInfra()

const child = spawn(command, args, {
  stdio: 'inherit',
  env: { ...process.env, ...infra.env },
})
for (const signal of ['SIGTERM', 'SIGHUP'] as const) {
  process.on(signal, () => child.kill(signal))
}

const [code, signal] = (await once(child, 'exit')) as [
  number | null,
  NodeJS.Signals | null,
]
process.exitCode = signal ? 128 + constants.signals[signal] : code
