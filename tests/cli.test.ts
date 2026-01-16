import { describe, expect, it } from '@effect/vitest'
import { Effect } from 'effect'
import { PlaywrightService } from '../src/services/PlaywrightService.js'
import type { Command, Response } from '../src/schemas/types.js'
import { mockResponse, mockErrorResponse } from './helpers.js'

const createRecorder = (responses: Map<string, unknown> | ((action: string) => unknown)) => {
  const commands: Command[] = []
  const handler = (cmd: Command): Response => {
    commands.push(cmd)
    const data = typeof responses === 'function' ? responses(cmd.action) : responses.get(cmd.action)
    return mockResponse(cmd.id, data ?? {})
  }
  return { commands, handler }
}

function assertSuccess<T>(response: Response<T>): asserts response is { id: string; success: true; data: T } {
  expect(response.success).toBe(true)
}

function assertError(response: Response): asserts response is { id: string; success: false; error: string } {
  expect(response.success).toBe(false)
}

describe('PlaywrightService', () => {
  describe('Navigation Commands', () => {
    it.effect('launch initializes browser', () => {
      const recorder = createRecorder(new Map([['launch', { launched: true }]]))

      return Effect.gen(function* () {
        const playwright = yield* PlaywrightService
        const response = yield* playwright.executeCommand({
          id: 'test-1',
          action: 'launch',
          headless: true,
        } as Command)

        assertSuccess(response)
        expect(response.data).toEqual({ launched: true })
        expect(recorder.commands).toHaveLength(1)
        expect(recorder.commands[0]).toMatchObject({
          action: 'launch',
          headless: true,
        })
      }).pipe(Effect.provide(PlaywrightService.Test(recorder.handler)))
    })

    it.effect('navigate sends URL', () => {
      const recorder = createRecorder(
        new Map([['navigate', { url: 'https://example.com', title: 'Example Domain' }]])
      )

      return Effect.gen(function* () {
        const playwright = yield* PlaywrightService
        const response = yield* playwright.executeCommand({
          id: 'test-2',
          action: 'navigate',
          url: 'https://example.com',
        } as Command)

        assertSuccess(response)
        expect(response.data).toEqual({ url: 'https://example.com', title: 'Example Domain' })
        expect(recorder.commands[0]).toMatchObject({
          action: 'navigate',
          url: 'https://example.com',
        })
      }).pipe(Effect.provide(PlaywrightService.Test(recorder.handler)))
    })

    it.effect('back navigates backward', () => {
      const recorder = createRecorder(new Map([['back', { url: 'https://previous.com' }]]))

      return Effect.gen(function* () {
        const playwright = yield* PlaywrightService
        const response = yield* playwright.executeCommand({
          id: 'test-3',
          action: 'back',
        } as Command)

        assertSuccess(response)
        expect(recorder.commands[0].action).toBe('back')
      }).pipe(Effect.provide(PlaywrightService.Test(recorder.handler)))
    })

    it.effect('forward navigates forward', () => {
      const recorder = createRecorder(new Map([['forward', { url: 'https://next.com' }]]))

      return Effect.gen(function* () {
        const playwright = yield* PlaywrightService
        const response = yield* playwright.executeCommand({
          id: 'test-4',
          action: 'forward',
        } as Command)

        assertSuccess(response)
        expect(recorder.commands[0].action).toBe('forward')
      }).pipe(Effect.provide(PlaywrightService.Test(recorder.handler)))
    })

    it.effect('reload refreshes page', () => {
      const recorder = createRecorder(new Map([['reload', { url: 'https://example.com' }]]))

      return Effect.gen(function* () {
        const playwright = yield* PlaywrightService
        const response = yield* playwright.executeCommand({
          id: 'test-5',
          action: 'reload',
        } as Command)

        assertSuccess(response)
        expect(recorder.commands[0].action).toBe('reload')
      }).pipe(Effect.provide(PlaywrightService.Test(recorder.handler)))
    })
  })

  describe('Element Interaction Commands', () => {
    it.effect('click sends selector', () => {
      const recorder = createRecorder(new Map([['click', {}]]))

      return Effect.gen(function* () {
        const playwright = yield* PlaywrightService
        const response = yield* playwright.executeCommand({
          id: 'test-6',
          action: 'click',
          selector: '#submit-btn',
        } as Command)

        assertSuccess(response)
        expect(recorder.commands[0]).toMatchObject({
          action: 'click',
          selector: '#submit-btn',
        })
      }).pipe(Effect.provide(PlaywrightService.Test(recorder.handler)))
    })

    it.effect('click with button option', () => {
      const recorder = createRecorder(new Map([['click', {}]]))

      return Effect.gen(function* () {
        const playwright = yield* PlaywrightService
        yield* playwright.executeCommand({
          id: 'test-7',
          action: 'click',
          selector: '#menu',
          button: 'right',
        } as Command)

        expect(recorder.commands[0]).toMatchObject({
          action: 'click',
          selector: '#menu',
          button: 'right',
        })
      }).pipe(Effect.provide(PlaywrightService.Test(recorder.handler)))
    })

    it.effect('click with count option', () => {
      const recorder = createRecorder(new Map([['click', {}]]))

      return Effect.gen(function* () {
        const playwright = yield* PlaywrightService
        yield* playwright.executeCommand({
          id: 'test-8',
          action: 'click',
          selector: '#text',
          clickCount: 3,
        } as Command)

        expect(recorder.commands[0]).toMatchObject({
          action: 'click',
          selector: '#text',
          clickCount: 3,
        })
      }).pipe(Effect.provide(PlaywrightService.Test(recorder.handler)))
    })

    it.effect('fill sends selector and value', () => {
      const recorder = createRecorder(new Map([['fill', {}]]))

      return Effect.gen(function* () {
        const playwright = yield* PlaywrightService
        yield* playwright.executeCommand({
          id: 'test-9',
          action: 'fill',
          selector: '#email',
          value: 'test@example.com',
        } as Command)

        expect(recorder.commands[0]).toMatchObject({
          action: 'fill',
          selector: '#email',
          value: 'test@example.com',
        })
      }).pipe(Effect.provide(PlaywrightService.Test(recorder.handler)))
    })

    it.effect('type sends text with options', () => {
      const recorder = createRecorder(new Map([['type', {}]]))

      return Effect.gen(function* () {
        const playwright = yield* PlaywrightService
        yield* playwright.executeCommand({
          id: 'test-10',
          action: 'type',
          selector: '#search',
          text: 'hello world',
          delay: 50,
        } as Command)

        expect(recorder.commands[0]).toMatchObject({
          action: 'type',
          selector: '#search',
          text: 'hello world',
          delay: 50,
        })
      }).pipe(Effect.provide(PlaywrightService.Test(recorder.handler)))
    })

    it.effect('hover over element', () => {
      const recorder = createRecorder(new Map([['hover', {}]]))

      return Effect.gen(function* () {
        const playwright = yield* PlaywrightService
        yield* playwright.executeCommand({
          id: 'test-11',
          action: 'hover',
          selector: '.dropdown-trigger',
        } as Command)

        expect(recorder.commands[0]).toMatchObject({
          action: 'hover',
          selector: '.dropdown-trigger',
        })
      }).pipe(Effect.provide(PlaywrightService.Test(recorder.handler)))
    })

    it.effect('check checkbox', () => {
      const recorder = createRecorder(new Map([['check', {}]]))

      return Effect.gen(function* () {
        const playwright = yield* PlaywrightService
        yield* playwright.executeCommand({
          id: 'test-12',
          action: 'check',
          selector: '#terms',
        } as Command)

        expect(recorder.commands[0]).toMatchObject({
          action: 'check',
          selector: '#terms',
        })
      }).pipe(Effect.provide(PlaywrightService.Test(recorder.handler)))
    })

    it.effect('uncheck checkbox', () => {
      const recorder = createRecorder(new Map([['uncheck', {}]]))

      return Effect.gen(function* () {
        const playwright = yield* PlaywrightService
        yield* playwright.executeCommand({
          id: 'test-13',
          action: 'uncheck',
          selector: '#subscribe',
        } as Command)

        expect(recorder.commands[0]).toMatchObject({
          action: 'uncheck',
          selector: '#subscribe',
        })
      }).pipe(Effect.provide(PlaywrightService.Test(recorder.handler)))
    })

    it.effect('press key', () => {
      const recorder = createRecorder(new Map([['press', {}]]))

      return Effect.gen(function* () {
        const playwright = yield* PlaywrightService
        yield* playwright.executeCommand({
          id: 'test-14',
          action: 'press',
          key: 'Enter',
        } as Command)

        expect(recorder.commands[0]).toMatchObject({
          action: 'press',
          key: 'Enter',
        })
      }).pipe(Effect.provide(PlaywrightService.Test(recorder.handler)))
    })

    it.effect('select option', () => {
      const recorder = createRecorder(new Map([['select', {}]]))

      return Effect.gen(function* () {
        const playwright = yield* PlaywrightService
        yield* playwright.executeCommand({
          id: 'test-15',
          action: 'select',
          selector: '#country',
          values: 'US',
        } as Command)

        expect(recorder.commands[0]).toMatchObject({
          action: 'select',
          selector: '#country',
          values: 'US',
        })
      }).pipe(Effect.provide(PlaywrightService.Test(recorder.handler)))
    })
  })

  describe('Content Commands', () => {
    it.effect('snapshot returns accessibility tree', () => {
      const snapshotData = {
        snapshot: '- document\n  - heading "Welcome"\n  - button "Submit"',
        refs: { e1: 'heading', e2: 'button' },
      }
      const recorder = createRecorder(new Map([['snapshot', snapshotData]]))

      return Effect.gen(function* () {
        const playwright = yield* PlaywrightService
        const response = yield* playwright.executeCommand({
          id: 'test-16',
          action: 'snapshot',
          interactive: true,
          compact: true,
        } as Command)

        assertSuccess(response)
        expect(response.data).toEqual(snapshotData)
        expect(recorder.commands[0]).toMatchObject({
          action: 'snapshot',
          interactive: true,
          compact: true,
        })
      }).pipe(Effect.provide(PlaywrightService.Test(recorder.handler)))
    })

    it.effect('screenshot with path', () => {
      const recorder = createRecorder(new Map([['screenshot', { path: '/tmp/screenshot.png' }]]))

      return Effect.gen(function* () {
        const playwright = yield* PlaywrightService
        const response = yield* playwright.executeCommand({
          id: 'test-17',
          action: 'screenshot',
          path: '/tmp/screenshot.png',
          fullPage: true,
        } as Command)

        assertSuccess(response)
        expect(recorder.commands[0]).toMatchObject({
          action: 'screenshot',
          path: '/tmp/screenshot.png',
          fullPage: true,
        })
      }).pipe(Effect.provide(PlaywrightService.Test(recorder.handler)))
    })

    it.effect('content returns HTML', () => {
      const recorder = createRecorder(
        new Map([['content', { html: '<html><body>Hello</body></html>' }]])
      )

      return Effect.gen(function* () {
        const playwright = yield* PlaywrightService
        const response = yield* playwright.executeCommand({
          id: 'test-18',
          action: 'content',
        } as Command)

        assertSuccess(response)
        expect(response.data).toEqual({ html: '<html><body>Hello</body></html>' })
      }).pipe(Effect.provide(PlaywrightService.Test(recorder.handler)))
    })

    it.effect('url returns current URL', () => {
      const recorder = createRecorder(new Map([['url', { url: 'https://example.com/page' }]]))

      return Effect.gen(function* () {
        const playwright = yield* PlaywrightService
        const response = yield* playwright.executeCommand({
          id: 'test-19',
          action: 'url',
        } as Command)

        assertSuccess(response)
        expect(response.data).toEqual({ url: 'https://example.com/page' })
      }).pipe(Effect.provide(PlaywrightService.Test(recorder.handler)))
    })

    it.effect('title returns page title', () => {
      const recorder = createRecorder(new Map([['title', { title: 'Example Page Title' }]]))

      return Effect.gen(function* () {
        const playwright = yield* PlaywrightService
        const response = yield* playwright.executeCommand({
          id: 'test-20',
          action: 'title',
        } as Command)

        assertSuccess(response)
        expect(response.data).toEqual({ title: 'Example Page Title' })
      }).pipe(Effect.provide(PlaywrightService.Test(recorder.handler)))
    })

    it.effect('getText returns element text', () => {
      const recorder = createRecorder(new Map([['gettext', { text: 'Button Label' }]]))

      return Effect.gen(function* () {
        const playwright = yield* PlaywrightService
        const response = yield* playwright.executeCommand({
          id: 'test-21',
          action: 'gettext',
          selector: '.btn-primary',
        } as Command)

        assertSuccess(response)
        expect(response.data).toEqual({ text: 'Button Label' })
      }).pipe(Effect.provide(PlaywrightService.Test(recorder.handler)))
    })

    it.effect('evaluate executes script', () => {
      const recorder = createRecorder(new Map([['evaluate', { result: 42 }]]))

      return Effect.gen(function* () {
        const playwright = yield* PlaywrightService
        const response = yield* playwright.executeCommand({
          id: 'test-22',
          action: 'evaluate',
          script: 'document.querySelectorAll("a").length',
        } as Command)

        assertSuccess(response)
        expect(response.data).toEqual({ result: 42 })
      }).pipe(Effect.provide(PlaywrightService.Test(recorder.handler)))
    })
  })

  describe('Tab Management Commands', () => {
    it.effect('tab_list returns tabs', () => {
      const tabsData = {
        tabs: [
          { index: 0, url: 'https://example.com', title: 'Example', active: true },
          { index: 1, url: 'https://other.com', title: 'Other', active: false },
        ],
        active: 0,
      }
      const recorder = createRecorder(new Map([['tab_list', tabsData]]))

      return Effect.gen(function* () {
        const playwright = yield* PlaywrightService
        const response = yield* playwright.executeCommand({
          id: 'test-23',
          action: 'tab_list',
        } as Command)

        assertSuccess(response)
        expect(response.data).toEqual(tabsData)
      }).pipe(Effect.provide(PlaywrightService.Test(recorder.handler)))
    })

    it.effect('tab_new creates tab', () => {
      const recorder = createRecorder(new Map([['tab_new', { index: 1, total: 2 }]]))

      return Effect.gen(function* () {
        const playwright = yield* PlaywrightService
        const response = yield* playwright.executeCommand({
          id: 'test-24',
          action: 'tab_new',
        } as Command)

        assertSuccess(response)
        expect(response.data).toEqual({ index: 1, total: 2 })
      }).pipe(Effect.provide(PlaywrightService.Test(recorder.handler)))
    })

    it.effect('tab_switch changes active tab', () => {
      const recorder = createRecorder(
        new Map([['tab_switch', { index: 1, url: 'https://other.com', title: 'Other' }]])
      )

      return Effect.gen(function* () {
        const playwright = yield* PlaywrightService
        const response = yield* playwright.executeCommand({
          id: 'test-25',
          action: 'tab_switch',
          index: 1,
        } as Command)

        assertSuccess(response)
        expect(recorder.commands[0]).toMatchObject({
          action: 'tab_switch',
          index: 1,
        })
      }).pipe(Effect.provide(PlaywrightService.Test(recorder.handler)))
    })

    it.effect('tab_close closes tab', () => {
      const recorder = createRecorder(new Map([['tab_close', { closed: 1, remaining: 1 }]]))

      return Effect.gen(function* () {
        const playwright = yield* PlaywrightService
        const response = yield* playwright.executeCommand({
          id: 'test-26',
          action: 'tab_close',
          index: 0,
        } as Command)

        assertSuccess(response)
        expect(response.data).toEqual({ closed: 1, remaining: 1 })
      }).pipe(Effect.provide(PlaywrightService.Test(recorder.handler)))
    })
  })

  describe('Wait Commands', () => {
    it.effect('wait for selector', () => {
      const recorder = createRecorder(new Map([['wait', {}]]))

      return Effect.gen(function* () {
        const playwright = yield* PlaywrightService
        yield* playwright.executeCommand({
          id: 'test-27',
          action: 'wait',
          selector: '.loaded',
          timeout: 5000,
          state: 'visible',
        } as Command)

        expect(recorder.commands[0]).toMatchObject({
          action: 'wait',
          selector: '.loaded',
          timeout: 5000,
          state: 'visible',
        })
      }).pipe(Effect.provide(PlaywrightService.Test(recorder.handler)))
    })
  })

  describe('Scroll Commands', () => {
    it.effect('scroll with direction', () => {
      const recorder = createRecorder(new Map([['scroll', {}]]))

      return Effect.gen(function* () {
        const playwright = yield* PlaywrightService
        yield* playwright.executeCommand({
          id: 'test-28',
          action: 'scroll',
          direction: 'down',
          amount: 500,
        } as Command)

        expect(recorder.commands[0]).toMatchObject({
          action: 'scroll',
          direction: 'down',
          amount: 500,
        })
      }).pipe(Effect.provide(PlaywrightService.Test(recorder.handler)))
    })

    it.effect('scroll with coordinates', () => {
      const recorder = createRecorder(new Map([['scroll', {}]]))

      return Effect.gen(function* () {
        const playwright = yield* PlaywrightService
        yield* playwright.executeCommand({
          id: 'test-29',
          action: 'scroll',
          x: 0,
          y: 1000,
        } as Command)

        expect(recorder.commands[0]).toMatchObject({
          action: 'scroll',
          x: 0,
          y: 1000,
        })
      }).pipe(Effect.provide(PlaywrightService.Test(recorder.handler)))
    })
  })

  describe('Console and Error Commands', () => {
    it.effect('console returns messages', () => {
      const messages = [
        { type: 'log', text: 'Hello', timestamp: 1000 },
        { type: 'error', text: 'Oops', timestamp: 2000 },
      ]
      const recorder = createRecorder(new Map([['console', { messages }]]))

      return Effect.gen(function* () {
        const playwright = yield* PlaywrightService
        const response = yield* playwright.executeCommand({
          id: 'test-30',
          action: 'console',
        } as Command)

        assertSuccess(response)
        expect(response.data).toEqual({ messages })
      }).pipe(Effect.provide(PlaywrightService.Test(recorder.handler)))
    })

    it.effect('errors returns page errors', () => {
      const errors = [{ message: 'ReferenceError: x is not defined', timestamp: 1500 }]
      const recorder = createRecorder(new Map([['errors', { errors }]]))

      return Effect.gen(function* () {
        const playwright = yield* PlaywrightService
        const response = yield* playwright.executeCommand({
          id: 'test-31',
          action: 'errors',
        } as Command)

        assertSuccess(response)
        expect(response.data).toEqual({ errors })
      }).pipe(Effect.provide(PlaywrightService.Test(recorder.handler)))
    })
  })

  describe('Close Command', () => {
    it.effect('close shuts down browser', () => {
      const recorder = createRecorder(new Map([['close', {}]]))

      return Effect.gen(function* () {
        const playwright = yield* PlaywrightService
        const response = yield* playwright.executeCommand({
          id: 'test-32',
          action: 'close',
        } as Command)

        assertSuccess(response)
        expect(recorder.commands[0].action).toBe('close')
      }).pipe(Effect.provide(PlaywrightService.Test(recorder.handler)))
    })
  })

  describe('Error Handling', () => {
    it.effect('handles error response', () =>
      Effect.gen(function* () {
        const playwright = yield* PlaywrightService
        const response = yield* playwright.executeCommand({
          id: 'test-33',
          action: 'click',
          selector: '#nonexistent',
        } as Command)

        assertError(response)
        expect(response.error).toBe('Element not found: #nonexistent')
      }).pipe(
        Effect.provide(
          PlaywrightService.Test(() =>
            mockErrorResponse('test-33', 'Element not found: #nonexistent')
          )
        )
      )
    )

    it.effect('handles navigation error', () =>
      Effect.gen(function* () {
        const playwright = yield* PlaywrightService
        const response = yield* playwright.executeCommand({
          id: 'test-34',
          action: 'navigate',
          url: 'https://invalid.example',
        } as Command)

        assertError(response)
        expect(response.error).toContain('Navigation failed')
      }).pipe(
        Effect.provide(
          PlaywrightService.Test(() =>
            mockErrorResponse('test-34', 'Navigation failed: DNS resolution error')
          )
        )
      )
    )
  })

  describe('Command ID Correlation', () => {
    it.effect('response ID matches request ID', () => {
      const recorder = createRecorder(new Map([['url', { url: 'https://test.com' }]]))

      return Effect.gen(function* () {
        const playwright = yield* PlaywrightService
        const response = yield* playwright.executeCommand({
          id: 'unique-request-id-12345',
          action: 'url',
        } as Command)

        expect(response.id).toBe('unique-request-id-12345')
      }).pipe(Effect.provide(PlaywrightService.Test(recorder.handler)))
    })
  })
})
