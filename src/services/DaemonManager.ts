/**
 * DaemonManager - Manages the lifecycle of the browser daemon process
 *
 * Handles spawning the daemon as a background process when needed,
 * checking if it's running, and connecting to it.
 */

import * as Effect from 'effect/Effect'
import * as Context from 'effect/Context'
import * as Layer from 'effect/Layer'
import * as Schedule from 'effect/Schedule'
import { FileSystem } from '@effect/platform'
import type { PlatformError } from '@effect/platform/Error'
import * as spawn from 'node:child_process'
import * as path from 'node:path'
import {
  getSocketPath,
  getPidPath,
  isDaemonRunning as checkDaemonRunningEffect,
} from '../daemon/server.js'
import {
  CliNotFoundError,
  DaemonSpawnError,
  DaemonTimeoutError,
  type DaemonManagerError,
} from '../errors.js'

export { getSocketPath, getPidPath }

/**
 * DaemonManager service interface
 */
export interface DaemonManagerService {
  /**
   * Ensure the daemon is running for a session.
   * Spawns the daemon if not already running.
   * Returns the socket path.
   */
  readonly ensureRunning: (
    session: string
  ) => Effect.Effect<string, DaemonManagerError | PlatformError, FileSystem.FileSystem>

  /**
   * Check if daemon is running for a session
   */
  readonly isRunning: (
    session: string
  ) => Effect.Effect<boolean, PlatformError, FileSystem.FileSystem>

  /**
   * Get socket path for a session
   */
  readonly getSocketPath: (session: string) => string
}

/**
 * DaemonManager context tag
 */
export class DaemonManager extends Context.Tag('DaemonManager')<
  DaemonManager,
  DaemonManagerService
>() {
  /**
   * Create a live DaemonManager layer
   */
  static Live = Layer.succeed(
    DaemonManager,
    DaemonManager.of({
      ensureRunning: (session: string) =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem
          const socketPath = getSocketPath(session)

          // Check if already running
          const isRunning = yield* checkDaemonRunningEffect(session)
          if (isRunning) {
            return socketPath
          }

          // Find the browser CLI executable
          const cliPath = yield* findCliPath(fs)

          // Determine how to spawn (bun for .ts files, direct for compiled)
          const isTypeScript = cliPath.endsWith('.ts')
          const command = isTypeScript ? 'bun' : cliPath
          const args = isTypeScript
            ? ['run', cliPath, '__daemon', '--session', session]
            : ['__daemon', '--session', session]

          // Spawn daemon as detached background process
          yield* Effect.try({
            try: () => {
              const child = spawn.spawn(command, args, {
                detached: true,
                stdio: 'ignore',
                env: { ...process.env },
              })
              child.unref()
            },
            catch: (e) =>
              new DaemonSpawnError({
                message: `Failed to spawn daemon: ${e}`,
                cause: e,
              }),
          })

          // Wait for daemon to be ready (socket file to appear)
          const checkSocket = fs.exists(socketPath).pipe(
            Effect.filterOrFail(
              (exists) => exists,
              () => new DaemonTimeoutError({ session, timeoutMs: 5000 })
            )
          )

          yield* checkSocket.pipe(
            Effect.retry(Schedule.recurs(50).pipe(Schedule.addDelay(() => '100 millis'))),
            Effect.catchAll(() =>
              Effect.fail(new DaemonTimeoutError({ session, timeoutMs: 5000 }))
            )
          )

          // Additional wait to ensure socket is accepting connections
          yield* Effect.sleep('100 millis')

          return socketPath
        }),

      isRunning: (session: string) => checkDaemonRunningEffect(session),

      getSocketPath: (session: string) => getSocketPath(session),
    })
  )

  /**
   * Test implementation that doesn't spawn actual processes
   */
  static Test = (mockSocketPath: string) =>
    Layer.succeed(
      DaemonManager,
      DaemonManager.of({
        ensureRunning: () => Effect.succeed(mockSocketPath),
        isRunning: () => Effect.succeed(true),
        getSocketPath: () => mockSocketPath,
      })
    )
}

/**
 * Find the CLI executable path
 */
const findCliPath = (fs: FileSystem.FileSystem) =>
  Effect.gen(function* () {
    // Try compiled binary first
    const binPath = path.join(process.cwd(), 'bin', 'browser')
    if (yield* fs.exists(binPath)) {
      return binPath
    }

    // Fall back to source (for development)
    const srcPath = path.join(process.cwd(), 'src', 'cli.ts')
    if (yield* fs.exists(srcPath)) {
      return srcPath
    }

    // Use current executable if running as compiled binary
    const currentExe = process.argv[1]
    if (currentExe && (yield* fs.exists(currentExe))) {
      return currentExe
    }

    return yield* Effect.fail(
      new CliNotFoundError({
        message: 'Could not find browser CLI executable',
      })
    )
  })
