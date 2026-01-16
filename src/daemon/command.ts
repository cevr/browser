/**
 * Hidden __daemon subcommand
 * This is spawned as a background process by the main CLI
 */

import * as Effect from 'effect/Effect'
import * as Command from '@effect/cli/Command'
import * as Options from '@effect/cli/Options'
import { startDaemon } from './server.js'

/**
 * Daemon command options
 */
const sessionOption = Options.text('session').pipe(
  Options.withDescription('Session identifier'),
  Options.withDefault('default')
)

/**
 * The __daemon command
 */
export const daemonCommand = Command.make(
  '__daemon',
  { session: sessionOption },
  ({ session }) =>
    Effect.gen(function* () {
      yield* Effect.logInfo(`Starting daemon for session: ${session}`)
      yield* startDaemon(session)
    })
).pipe(
  Command.withDescription('Internal daemon process (do not call directly)')
)
