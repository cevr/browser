import { Layer } from 'effect'
import { DaemonManager } from '../src/services/DaemonManager.js'
import { PlaywrightService } from '../src/services/PlaywrightService.js'
import type { Command, Response } from '../src/schemas/types.js'

export const mockResponse = <T>(id: string, data: T): Response => ({
  id,
  success: true,
  data,
})

export const mockErrorResponse = (id: string, error: string): Response => ({
  id,
  success: false,
  error,
})

export type CommandRecorder = {
  commands: Command[]
  handler: (cmd: Command) => Response
}

export const createCommandRecorder = (
  responses: Map<string, unknown> | ((action: string) => unknown)
): CommandRecorder => {
  const commands: Command[] = []

  const handler = (cmd: Command): Response => {
    commands.push(cmd)
    const data =
      typeof responses === 'function' ? responses(cmd.action) : responses.get(cmd.action)
    return mockResponse(cmd.id, data ?? {})
  }

  return { commands, handler }
}

export const TestLayers = {
  daemon: DaemonManager.Test('/tmp/test.sock'),
}

export const createTestLayer = (handler: (cmd: Command) => Response) =>
  Layer.mergeAll(DaemonManager.Test('/tmp/test.sock'), PlaywrightService.Test(handler))
