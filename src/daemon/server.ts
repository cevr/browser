/**
 * Unix socket server for browser daemon
 * Listens for JSON commands and executes them against PlaywrightService
 */

import * as Effect from 'effect/Effect'
import * as Schema from 'effect/Schema'
import * as ManagedRuntime from 'effect/ManagedRuntime'
import { FileSystem } from '@effect/platform'
import type { PlatformError } from '@effect/platform/Error'
import * as net from 'node:net'
import * as path from 'node:path'
import * as os from 'node:os'
import { PlaywrightService, errorResponse } from '../services/PlaywrightService.js'
import type { Command, Response } from '../schemas/types.js'

/**
 * Error when starting daemon server fails
 */
export class DaemonServerError extends Schema.TaggedError<DaemonServerError>()(
  'DaemonServerError',
  {
    message: Schema.String,
    cause: Schema.optional(Schema.Unknown),
  }
) {}

/**
 * Error when sending command to daemon fails
 */
export class DaemonCommandError extends Schema.TaggedError<DaemonCommandError>()(
  'DaemonCommandError',
  {
    message: Schema.String,
    cause: Schema.optional(Schema.Unknown),
  }
) {}

/**
 * Session identifier for socket paths
 */
export function getSocketPath(session: string = 'default'): string {
  const tmpDir = os.tmpdir()
  return path.join(tmpDir, `browser-${session}.sock`)
}

/**
 * Get PID file path for a session
 */
export function getPidPath(session: string = 'default'): string {
  const tmpDir = os.tmpdir()
  return path.join(tmpDir, `browser-${session}.pid`)
}

/**
 * Parse a JSON command from string
 */
function parseCommand(
  input: string
): { success: true; command: Command } | { success: false; error: string; id?: string } {
  try {
    const json = JSON.parse(input) as unknown

    if (typeof json !== 'object' || json === null) {
      return { success: false, error: 'Invalid command: not an object' }
    }

    const obj = json as Record<string, unknown>

    if (typeof obj.id !== 'string') {
      return { success: false, error: 'Invalid command: missing id' }
    }

    if (typeof obj.action !== 'string') {
      return { success: false, error: 'Invalid command: missing action', id: obj.id }
    }

    return { success: true, command: obj as unknown as Command }
  } catch {
    return { success: false, error: 'Invalid JSON' }
  }
}

/**
 * Start the daemon server using PlaywrightService
 */
export const startDaemon = (
  session: string = 'default'
): Effect.Effect<void, DaemonServerError | PlatformError, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const socketPath = getSocketPath(session)
    const pidPath = getPidPath(session)

    // Clean up existing socket if present
    const socketExists = yield* fs.exists(socketPath)
    if (socketExists) {
      yield* fs.remove(socketPath)
    }

    // Write PID file
    yield* fs.writeFileString(pidPath, String(process.pid))

    // Create the PlaywrightService layer and managed runtime
    const playwrightLayer = PlaywrightService.make(session)
    const managedRuntime = ManagedRuntime.make(playwrightLayer)
    const runPromise = <A, E>(effect: Effect.Effect<A, E, PlaywrightService>) =>
      managedRuntime.runPromise(effect)

    let shouldClose = false

    // Create server
    const server = net.createServer((socket) => {
      let buffer = ''

      socket.on('data', async (data) => {
        buffer += data.toString()

        const lines = buffer.split('\n')
        buffer = lines.pop() ?? ''

        for (const line of lines) {
          if (!line.trim()) continue

          const parseResult = parseCommand(line)
          let response: Response

          if (!parseResult.success) {
            response = errorResponse(parseResult.id ?? 'unknown', parseResult.error)
          } else {
            // Execute command using PlaywrightService
            response = await runPromise(
              Effect.gen(function* () {
                const playwright = yield* PlaywrightService
                return yield* playwright.executeCommand(parseResult.command)
              })
            )

            if (parseResult.command.action === 'close') {
              shouldClose = true
            }
          }

          socket.write(JSON.stringify(response) + '\n')

          if (shouldClose) {
            socket.end()
            server.close()
          }
        }
      })

      socket.on('error', (err) => {
        console.error('Socket error:', err.message)
      })
    })

    // Start listening
    yield* Effect.async<void, DaemonServerError>((resume) => {
      server.listen(socketPath, () => {
        console.error(`Daemon listening on ${socketPath}`)
      })

      server.on('error', (err) => {
        resume(
          Effect.fail(
            new DaemonServerError({
              message: `Server error: ${err.message}`,
              cause: err,
            })
          )
        )
      })

      server.on('close', () => {
        // Clean up - use sync operations in callback
        try {
          require('node:fs').unlinkSync(socketPath)
        } catch {}
        try {
          require('node:fs').unlinkSync(pidPath)
        } catch {}
        resume(Effect.succeed(undefined))
      })

      process.on('SIGINT', () => {
        runPromise(
          Effect.gen(function* () {
            const playwright = yield* PlaywrightService
            yield* playwright.executeCommand({ id: 'shutdown', action: 'close' })
          })
        ).finally(() => {
          server.close()
        })
      })

      process.on('SIGTERM', () => {
        runPromise(
          Effect.gen(function* () {
            const playwright = yield* PlaywrightService
            yield* playwright.executeCommand({ id: 'shutdown', action: 'close' })
          })
        ).finally(() => {
          server.close()
        })
      })
    })
  })

/**
 * Check if daemon is running for a session
 */
export const isDaemonRunning = (
  session: string = 'default'
): Effect.Effect<boolean, PlatformError, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const pidPath = getPidPath(session)
    const socketPath = getSocketPath(session)

    const pidExists = yield* fs.exists(pidPath)
    const socketExists = yield* fs.exists(socketPath)

    if (!pidExists || !socketExists) {
      return false
    }

    const pidContent = yield* fs.readFileString(pidPath).pipe(Effect.orElseSucceed(() => ''))
    const pid = parseInt(pidContent.trim(), 10)

    if (isNaN(pid)) {
      return false
    }

    try {
      process.kill(pid, 0)
      return true
    } catch {
      yield* fs.remove(pidPath).pipe(Effect.ignore)
      yield* fs.remove(socketPath).pipe(Effect.ignore)
      return false
    }
  })

/**
 * Send a command to the daemon and get response
 */
export const sendCommand = (
  command: Command,
  session: string = 'default'
): Effect.Effect<Response, DaemonCommandError> =>
  Effect.async((resume) => {
    const socketPath = getSocketPath(session)
    const socket = net.createConnection(socketPath)
    let buffer = ''

    socket.on('connect', () => {
      socket.write(JSON.stringify(command) + '\n')
    })

    socket.on('data', (data) => {
      buffer += data.toString()
      const lines = buffer.split('\n')
      buffer = lines.pop() ?? ''

      for (const line of lines) {
        if (!line.trim()) continue
        try {
          const response = JSON.parse(line) as Response
          socket.end()
          resume(Effect.succeed(response))
        } catch (e) {
          socket.end()
          resume(
            Effect.fail(
              new DaemonCommandError({
                message: `Invalid response: ${line}`,
                cause: e,
              })
            )
          )
        }
      }
    })

    socket.on('error', (err) => {
      resume(
        Effect.fail(
          new DaemonCommandError({
            message: `Connection error: ${err.message}`,
            cause: err,
          })
        )
      )
    })

    socket.on('timeout', () => {
      socket.destroy()
      resume(
        Effect.fail(
          new DaemonCommandError({
            message: 'Connection timeout',
          })
        )
      )
    })

    socket.setTimeout(30000)
  })
