/**
 * Tagged errors for the browser CLI
 */

import * as Schema from 'effect/Schema'

// =============================================================================
// Daemon Lifecycle Errors
// =============================================================================

export class CliNotFoundError extends Schema.TaggedError<CliNotFoundError>()('CliNotFoundError', {
  message: Schema.String,
}) {}

export class DaemonSpawnError extends Schema.TaggedError<DaemonSpawnError>()('DaemonSpawnError', {
  message: Schema.String,
  cause: Schema.optional(Schema.Unknown),
}) {}

export class DaemonTimeoutError extends Schema.TaggedError<DaemonTimeoutError>()(
  'DaemonTimeoutError',
  {
    session: Schema.String,
    timeoutMs: Schema.Number,
  }
) {
  override get message() {
    return `Daemon for session '${this.session}' failed to start within ${this.timeoutMs}ms`
  }
}

// =============================================================================
// Socket Communication Errors
// =============================================================================

export class SocketConnectionError extends Schema.TaggedError<SocketConnectionError>()(
  'SocketConnectionError',
  {
    socketPath: Schema.String,
    reason: Schema.String,
    cause: Schema.optional(Schema.Unknown),
  }
) {
  override get message() {
    return `Socket connection failed (${this.socketPath}): ${this.reason}`
  }
}

export class SocketTimeoutError extends Schema.TaggedError<SocketTimeoutError>()(
  'SocketTimeoutError',
  {
    socketPath: Schema.String,
    timeoutMs: Schema.Number,
  }
) {
  override get message() {
    return `Socket connection timed out after ${this.timeoutMs}ms: ${this.socketPath}`
  }
}

export class SocketProtocolError extends Schema.TaggedError<SocketProtocolError>()(
  'SocketProtocolError',
  {
    reason: Schema.String,
    cause: Schema.optional(Schema.Unknown),
  }
) {
  override get message() {
    return `Socket protocol error: ${this.reason}`
  }
}

// =============================================================================
// Command Errors
// =============================================================================

export class DaemonError extends Schema.TaggedError<DaemonError>()('DaemonError', {
  message: Schema.String,
  commandId: Schema.String,
}) {}

export class CommandTimeoutError extends Schema.TaggedError<CommandTimeoutError>()(
  'CommandTimeoutError',
  {
    command: Schema.String,
    timeoutMs: Schema.Number,
  }
) {
  override get message() {
    return `Command '${this.command}' timed out after ${this.timeoutMs}ms`
  }
}

// =============================================================================
// Type Unions
// =============================================================================

export type DaemonManagerError = CliNotFoundError | DaemonSpawnError | DaemonTimeoutError

export type SocketError = SocketConnectionError | SocketTimeoutError | SocketProtocolError
