/**
 * PlaywrightService - Effect wrapper for Playwright browser operations
 *
 * Manages browser lifecycle, page state, and all Playwright interactions
 * using Effect patterns. State is managed via Ref for thread-safety.
 */

import * as Effect from 'effect/Effect'
import * as Context from 'effect/Context'
import * as Layer from 'effect/Layer'
import * as Ref from 'effect/Ref'
import * as Schema from 'effect/Schema'
import {
  chromium,
  firefox,
  webkit,
  type Browser,
  type BrowserContext,
  type Page,
  type Frame,
} from 'playwright-core'
import * as os from 'node:os'
import * as path from 'node:path'
import * as fs from 'node:fs'
import type { Command, Response, LaunchCommand } from '../schemas/types.js'
import {
  type RefMap,
  getEnhancedSnapshot,
  parseRef,
  getSnapshotStats,
} from '../daemon/snapshot.js'

// =============================================================================
// Errors
// =============================================================================

export class BrowserNotLaunchedError extends Schema.TaggedError<BrowserNotLaunchedError>()(
  'BrowserNotLaunchedError',
  {}
) {
  override get message() {
    return 'Browser not launched. Call launch first.'
  }
}

export class LaunchError extends Schema.TaggedError<LaunchError>()('LaunchError', {
  reason: Schema.String,
  cause: Schema.optional(Schema.Unknown),
}) {
  override get message() {
    return `Failed to launch browser: ${this.reason}`
  }
}

export class PageError extends Schema.TaggedError<PageError>()('PageError', {
  operation: Schema.String,
  cause: Schema.optional(Schema.Unknown),
}) {
  override get message() {
    return `Page operation failed: ${this.operation}`
  }
}

export class ElementError extends Schema.TaggedError<ElementError>()('ElementError', {
  selector: Schema.String,
  operation: Schema.String,
  cause: Schema.optional(Schema.Unknown),
}) {
  override get message() {
    return `Element operation '${this.operation}' failed for selector: ${this.selector}`
  }
}

export class TabError extends Schema.TaggedError<TabError>()('TabError', {
  reason: Schema.String,
}) {
  override get message() {
    return `Tab operation failed: ${this.reason}`
  }
}

export class FrameError extends Schema.TaggedError<FrameError>()('FrameError', {
  reason: Schema.String,
}) {
  override get message() {
    return `Frame operation failed: ${this.reason}`
  }
}

export type PlaywrightError =
  | BrowserNotLaunchedError
  | LaunchError
  | PageError
  | ElementError
  | TabError
  | FrameError

// =============================================================================
// Response Helpers
// =============================================================================

function ok<T>(id: string, data: T): Response<T> {
  return { id, success: true, data }
}

function err(id: string, error: string): Response {
  return { id, success: false, error }
}

// =============================================================================
// State Types
// =============================================================================

interface ConsoleMessage {
  type: string
  text: string
  timestamp: number
}

interface PageErrorLog {
  message: string
  timestamp: number
}

interface PlaywrightState {
  browser: Browser | null
  contexts: BrowserContext[]
  pages: Page[]
  activePageIndex: number
  activeFrame: Frame | null
  refMap: RefMap
  consoleMessages: ConsoleMessage[]
  pageErrors: PageErrorLog[]
  sessionId: string
  profilePath: string | null
}

const initialState = (sessionId: string): PlaywrightState => ({
  browser: null,
  contexts: [],
  pages: [],
  activePageIndex: 0,
  activeFrame: null,
  refMap: {},
  consoleMessages: [],
  pageErrors: [],
  sessionId,
  profilePath: null,
})

// =============================================================================
// Profile Helpers
// =============================================================================

function getDefaultChromeProfilePath(): string {
  const platform = os.platform()
  const home = os.homedir()

  switch (platform) {
    case 'darwin':
      return path.join(home, 'Library', 'Application Support', 'Google', 'Chrome')
    case 'win32':
      return path.join(home, 'AppData', 'Local', 'Google', 'Chrome', 'User Data')
    case 'linux':
      return path.join(home, '.config', 'google-chrome')
    default:
      return path.join(home, '.config', 'chromium')
  }
}

function copyProfileToTemp(sourcePath: string, sessionId: string): string {
  const tempDir = path.join(os.tmpdir(), `browser-profile-${sessionId}`)

  if (fs.existsSync(tempDir)) {
    return tempDir
  }

  fs.mkdirSync(tempDir, { recursive: true })

  const filesToCopy = [
    'Default/Cookies',
    'Default/Local Storage',
    'Default/Session Storage',
    'Default/IndexedDB',
    'Default/Preferences',
    'Default/Web Data',
    'Default/Login Data',
    'Local State',
  ]

  for (const file of filesToCopy) {
    const src = path.join(sourcePath, file)
    const dest = path.join(tempDir, file)

    if (fs.existsSync(src)) {
      const destDir = path.dirname(dest)
      fs.mkdirSync(destDir, { recursive: true })

      try {
        const stat = fs.statSync(src)
        if (stat.isDirectory()) {
          fs.cpSync(src, dest, { recursive: true })
        } else {
          fs.copyFileSync(src, dest)
        }
      } catch {
        // Ignore copy errors (file might be locked)
      }
    }
  }

  return tempDir
}

// =============================================================================
// Service Interface
// =============================================================================

export interface PlaywrightServiceInterface {
  /** Execute a command and return a response */
  readonly executeCommand: (command: Command) => Effect.Effect<Response>
}

// =============================================================================
// Service Implementation
// =============================================================================

export class PlaywrightService extends Context.Tag('PlaywrightService')<
  PlaywrightService,
  PlaywrightServiceInterface
>() {
  /**
   * Create a live PlaywrightService layer for a session
   */
  static make = (sessionId: string = 'default') =>
    Layer.effect(
      PlaywrightService,
      Effect.gen(function* () {
        const state = yield* Ref.make<PlaywrightState>(initialState(sessionId))

        // =====================================================================
        // Internal helpers
        // =====================================================================

        const setupPageTracking = (page: Page) => {
          page.on('console', (msg) => {
            Effect.runSync(
              Ref.update(state, (s) => ({
                ...s,
                consoleMessages: [
                  ...s.consoleMessages,
                  { type: msg.type(), text: msg.text(), timestamp: Date.now() },
                ],
              }))
            )
          })

          page.on('pageerror', (error) => {
            Effect.runSync(
              Ref.update(state, (s) => ({
                ...s,
                pageErrors: [...s.pageErrors, { message: error.message, timestamp: Date.now() }],
              }))
            )
          })
        }

        const getPage = Effect.gen(function* () {
          const s = yield* Ref.get(state)
          if (s.pages.length === 0) {
            return yield* Effect.fail(new BrowserNotLaunchedError({}))
          }
          return s.pages[s.activePageIndex]
        })

        const getContext = Effect.gen(function* () {
          const s = yield* Ref.get(state)
          if (s.contexts.length === 0) {
            return yield* Effect.fail(new BrowserNotLaunchedError({}))
          }
          return s.contexts[0]
        })

        const getFrame = Effect.gen(function* () {
          const s = yield* Ref.get(state)
          if (s.activeFrame) {
            return s.activeFrame
          }
          const page = yield* getPage
          return page.mainFrame()
        })

        const getLocator = (selectorOrRef: string) =>
          Effect.gen(function* () {
            const page = yield* getPage
            const s = yield* Ref.get(state)

            const ref = parseRef(selectorOrRef)
            if (ref) {
              const refData = s.refMap[ref]
              if (refData) {
                if (refData.name) {
                  return page.getByRole(refData.role as Parameters<Page['getByRole']>[0], {
                    name: refData.name,
                  })
                }
                return page.getByRole(refData.role as Parameters<Page['getByRole']>[0])
              }
            }

            return page.locator(selectorOrRef)
          })

        // =====================================================================
        // Command handlers
        // =====================================================================

        const launch = (cmd: LaunchCommand) =>
          Effect.gen(function* () {
            const s = yield* Ref.get(state)

            if (s.browser !== null || s.contexts.length > 0) {
              return ok(cmd.id, { launched: true })
            }

            const browserType = cmd.browser ?? 'chromium'
            const launcher =
              browserType === 'firefox' ? firefox : browserType === 'webkit' ? webkit : chromium

            if (cmd.profile) {
              const profileSource =
                typeof cmd.profile === 'string' ? cmd.profile : getDefaultChromeProfilePath()

              const profilePath = copyProfileToTemp(profileSource, s.sessionId)

              const context = yield* Effect.tryPromise({
                try: () =>
                  launcher.launchPersistentContext(profilePath, {
                    headless: cmd.headless ?? true,
                    viewport: cmd.viewport ?? { width: 1280, height: 720 },
                    ignoreDefaultArgs: ['--enable-automation'],
                  }),
                catch: (e) => new LaunchError({ reason: String(e), cause: e }),
              })

              context.setDefaultTimeout(10000)

              const existingPages = context.pages()
              const pages =
                existingPages.length > 0
                  ? existingPages
                  : [
                      yield* Effect.tryPromise({
                        try: () => context.newPage(),
                        catch: (e) => new LaunchError({ reason: 'Failed to create page', cause: e }),
                      }),
                    ]

              for (const page of pages) {
                setupPageTracking(page)
              }

              yield* Ref.set(state, {
                ...s,
                browser: null,
                contexts: [context],
                pages,
                activePageIndex: 0,
                profilePath,
              })

              return ok(cmd.id, { launched: true })
            }

            const browser = yield* Effect.tryPromise({
              try: () => launcher.launch({ headless: cmd.headless ?? true }),
              catch: (e) => new LaunchError({ reason: String(e), cause: e }),
            })

            const context = yield* Effect.tryPromise({
              try: () =>
                browser.newContext({
                  viewport: cmd.viewport ?? { width: 1280, height: 720 },
                }),
              catch: (e) => new LaunchError({ reason: 'Failed to create context', cause: e }),
            })

            context.setDefaultTimeout(10000)

            const page = yield* Effect.tryPromise({
              try: () => context.newPage(),
              catch: (e) => new LaunchError({ reason: 'Failed to create page', cause: e }),
            })

            setupPageTracking(page)

            yield* Ref.set(state, {
              ...s,
              browser,
              contexts: [context],
              pages: [page],
              activePageIndex: 0,
            })

            return ok(cmd.id, { launched: true })
          })

        const close = (cmd: Command) =>
          Effect.gen(function* () {
            const s = yield* Ref.get(state)

            for (const page of s.pages) {
              yield* Effect.tryPromise({
                try: () => page.close(),
                catch: (e) => new PageError({ operation: 'close page', cause: e }),
              }).pipe(Effect.ignore)
            }

            for (const context of s.contexts) {
              yield* Effect.tryPromise({
                try: () => context.close(),
                catch: (e) => new PageError({ operation: 'close context', cause: e }),
              }).pipe(Effect.ignore)
            }

            if (s.browser) {
              yield* Effect.tryPromise({
                try: () => s.browser!.close(),
                catch: (e) => new LaunchError({ reason: 'Failed to close browser', cause: e }),
              }).pipe(Effect.ignore)
            }

            yield* Ref.set(state, initialState(s.sessionId))
            return ok(cmd.id, { closed: true })
          })

        const navigate = (cmd: Command & { url: string; waitUntil?: string }) =>
          Effect.gen(function* () {
            const page = yield* getPage

            yield* Effect.tryPromise({
              try: () =>
                page.goto(cmd.url, { waitUntil: (cmd.waitUntil as 'load') ?? 'load' }),
              catch: (e) => new PageError({ operation: `navigate to ${cmd.url}`, cause: e }),
            })

            const title = yield* Effect.tryPromise({
              try: () => page.title(),
              catch: () => new PageError({ operation: 'get title' }),
            })

            return ok(cmd.id, { url: page.url(), title })
          })

        const click = (
          cmd: Command & { selector: string; button?: string; clickCount?: number; delay?: number }
        ) =>
          Effect.gen(function* () {
            const locator = yield* getLocator(cmd.selector)

            yield* Effect.tryPromise({
              try: () =>
                locator.click({
                  button: cmd.button as 'left' | 'right' | 'middle',
                  clickCount: cmd.clickCount,
                  delay: cmd.delay,
                }),
              catch: (e) => new ElementError({ selector: cmd.selector, operation: 'click', cause: e }),
            })

            return ok(cmd.id, { clicked: true })
          })

        const type = (
          cmd: Command & { selector: string; text: string; delay?: number; clear?: boolean }
        ) =>
          Effect.gen(function* () {
            const locator = yield* getLocator(cmd.selector)

            if (cmd.clear) {
              yield* Effect.tryPromise({
                try: () => locator.fill(''),
                catch: (e) => new ElementError({ selector: cmd.selector, operation: 'clear', cause: e }),
              })
            }

            yield* Effect.tryPromise({
              try: () => locator.pressSequentially(cmd.text, { delay: cmd.delay }),
              catch: (e) => new ElementError({ selector: cmd.selector, operation: 'type', cause: e }),
            })

            return ok(cmd.id, { typed: true })
          })

        const fill = (cmd: Command & { selector: string; value: string }) =>
          Effect.gen(function* () {
            const locator = yield* getLocator(cmd.selector)

            yield* Effect.tryPromise({
              try: () => locator.fill(cmd.value),
              catch: (e) => new ElementError({ selector: cmd.selector, operation: 'fill', cause: e }),
            })

            return ok(cmd.id, { filled: true })
          })

        const press = (cmd: Command & { key: string; selector?: string }) =>
          Effect.gen(function* () {
            const page = yield* getPage

            yield* Effect.tryPromise({
              try: () =>
                cmd.selector ? page.press(cmd.selector, cmd.key) : page.keyboard.press(cmd.key),
              catch: (e) => new PageError({ operation: `press ${cmd.key}`, cause: e }),
            })

            return ok(cmd.id, { pressed: true })
          })

        const screenshot = (
          cmd: Command & {
            path?: string
            fullPage?: boolean
            selector?: string
            format?: 'png' | 'jpeg'
            quality?: number
          }
        ) =>
          Effect.gen(function* () {
            const page = yield* getPage

            const options: Parameters<Page['screenshot']>[0] = {
              fullPage: cmd.fullPage,
              type: cmd.format ?? 'png',
            }

            if (cmd.format === 'jpeg' && cmd.quality !== undefined) {
              options.quality = cmd.quality
            }

            const target = cmd.selector ? page.locator(cmd.selector) : page

            if (cmd.path) {
              yield* Effect.tryPromise({
                try: () => target.screenshot({ ...options, path: cmd.path }),
                catch: (e) => new PageError({ operation: 'screenshot', cause: e }),
              })
              return ok(cmd.id, { path: cmd.path })
            } else {
              const buffer = yield* Effect.tryPromise({
                try: () => target.screenshot(options),
                catch: (e) => new PageError({ operation: 'screenshot', cause: e }),
              })
              return ok(cmd.id, { base64: buffer.toString('base64') })
            }
          })

        const snapshot = (
          cmd: Command & {
            interactive?: boolean
            maxDepth?: number
            compact?: boolean
            selector?: string
          }
        ) =>
          Effect.gen(function* () {
            const page = yield* getPage
            const result = yield* Effect.tryPromise({
              try: () =>
                getEnhancedSnapshot(page, {
                  interactive: cmd.interactive,
                  maxDepth: cmd.maxDepth,
                  compact: cmd.compact,
                  selector: cmd.selector,
                }),
              catch: (e) => new PageError({ operation: 'snapshot', cause: e }),
            })

            yield* Ref.update(state, (s) => ({ ...s, refMap: result.refs }))
            const stats = getSnapshotStats(result.tree, result.refs)

            return ok(cmd.id, {
              snapshot: result.tree || 'Empty page',
              refs: result.refs,
              stats,
            })
          })

        const evaluate = (cmd: Command & { script: string }) =>
          Effect.gen(function* () {
            const page = yield* getPage

            const result = yield* Effect.tryPromise({
              try: () => page.evaluate(cmd.script),
              catch: (e) => new PageError({ operation: 'evaluate', cause: e }),
            })

            return ok(cmd.id, { result })
          })

        const wait = (
          cmd: Command & { selector?: string; timeout?: number; state?: string }
        ) =>
          Effect.gen(function* () {
            const page = yield* getPage

            if (cmd.selector) {
              yield* Effect.tryPromise({
                try: () =>
                  page.waitForSelector(cmd.selector!, {
                    state: (cmd.state as 'visible') ?? 'visible',
                    timeout: cmd.timeout,
                  }),
                catch: (e) =>
                  new ElementError({ selector: cmd.selector!, operation: 'waitForSelector', cause: e }),
              })
            } else if (cmd.timeout) {
              yield* Effect.tryPromise({
                try: () => page.waitForTimeout(cmd.timeout!),
                catch: (e) => new PageError({ operation: 'waitForTimeout', cause: e }),
              })
            } else {
              yield* Effect.tryPromise({
                try: () => page.waitForLoadState('load'),
                catch: (e) => new PageError({ operation: 'waitForLoadState', cause: e }),
              })
            }

            return ok(cmd.id, { waited: true })
          })

        const scroll = (
          cmd: Command & {
            selector?: string
            direction?: string
            amount?: number
            x?: number
            y?: number
          }
        ) =>
          Effect.gen(function* () {
            const page = yield* getPage

            if (cmd.selector) {
              const element = page.locator(cmd.selector)
              yield* Effect.tryPromise({
                try: () => element.scrollIntoViewIfNeeded(),
                catch: (e) =>
                  new ElementError({ selector: cmd.selector!, operation: 'scrollIntoView', cause: e }),
              })

              if (cmd.x !== undefined || cmd.y !== undefined) {
                yield* Effect.tryPromise({
                  try: () =>
                    element.evaluate(
                      (el, { x, y }) => el.scrollBy(x ?? 0, y ?? 0),
                      { x: cmd.x, y: cmd.y }
                    ),
                  catch: (e) =>
                    new ElementError({ selector: cmd.selector!, operation: 'scroll', cause: e }),
                })
              }
            } else {
              let deltaX = cmd.x ?? 0
              let deltaY = cmd.y ?? 0

              if (cmd.direction) {
                const amount = cmd.amount ?? 100
                switch (cmd.direction) {
                  case 'up':
                    deltaY = -amount
                    break
                  case 'down':
                    deltaY = amount
                    break
                  case 'left':
                    deltaX = -amount
                    break
                  case 'right':
                    deltaX = amount
                    break
                }
              }

              yield* Effect.tryPromise({
                try: () => page.evaluate(`window.scrollBy(${deltaX}, ${deltaY})`),
                catch: (e) => new PageError({ operation: 'scroll', cause: e }),
              })
            }

            return ok(cmd.id, { scrolled: true })
          })

        const select = (cmd: Command & { selector: string; values: string | string[] }) =>
          Effect.gen(function* () {
            const locator = yield* getLocator(cmd.selector)
            const values = Array.isArray(cmd.values) ? cmd.values : [cmd.values]

            yield* Effect.tryPromise({
              try: () => locator.selectOption(values),
              catch: (e) => new ElementError({ selector: cmd.selector, operation: 'select', cause: e }),
            })

            return ok(cmd.id, { selected: values })
          })

        const hover = (cmd: Command & { selector: string }) =>
          Effect.gen(function* () {
            const locator = yield* getLocator(cmd.selector)

            yield* Effect.tryPromise({
              try: () => locator.hover(),
              catch: (e) => new ElementError({ selector: cmd.selector, operation: 'hover', cause: e }),
            })

            return ok(cmd.id, { hovered: true })
          })

        const content = (cmd: Command & { selector?: string }) =>
          Effect.gen(function* () {
            const page = yield* getPage

            const html = yield* Effect.tryPromise({
              try: () => (cmd.selector ? page.locator(cmd.selector).innerHTML() : page.content()),
              catch: (e) => new PageError({ operation: 'content', cause: e }),
            })

            return ok(cmd.id, { html })
          })

        const check = (cmd: Command & { selector: string }) =>
          Effect.gen(function* () {
            const locator = yield* getLocator(cmd.selector)

            yield* Effect.tryPromise({
              try: () => locator.check(),
              catch: (e) => new ElementError({ selector: cmd.selector, operation: 'check', cause: e }),
            })

            return ok(cmd.id, { checked: true })
          })

        const uncheck = (cmd: Command & { selector: string }) =>
          Effect.gen(function* () {
            const locator = yield* getLocator(cmd.selector)

            yield* Effect.tryPromise({
              try: () => locator.uncheck(),
              catch: (e) => new ElementError({ selector: cmd.selector, operation: 'uncheck', cause: e }),
            })

            return ok(cmd.id, { unchecked: true })
          })

        const upload = (cmd: Command & { selector: string; files: string | string[] }) =>
          Effect.gen(function* () {
            const locator = yield* getLocator(cmd.selector)
            const files = Array.isArray(cmd.files) ? cmd.files : [cmd.files]

            yield* Effect.tryPromise({
              try: () => locator.setInputFiles(files),
              catch: (e) => new ElementError({ selector: cmd.selector, operation: 'upload', cause: e }),
            })

            return ok(cmd.id, { uploaded: files })
          })

        const dblclick = (cmd: Command & { selector: string }) =>
          Effect.gen(function* () {
            const locator = yield* getLocator(cmd.selector)

            yield* Effect.tryPromise({
              try: () => locator.dblclick(),
              catch: (e) => new ElementError({ selector: cmd.selector, operation: 'dblclick', cause: e }),
            })

            return ok(cmd.id, { clicked: true })
          })

        const focus = (cmd: Command & { selector: string }) =>
          Effect.gen(function* () {
            const locator = yield* getLocator(cmd.selector)

            yield* Effect.tryPromise({
              try: () => locator.focus(),
              catch: (e) => new ElementError({ selector: cmd.selector, operation: 'focus', cause: e }),
            })

            return ok(cmd.id, { focused: true })
          })

        const drag = (cmd: Command & { source: string; target: string }) =>
          Effect.gen(function* () {
            const frame = yield* getFrame

            yield* Effect.tryPromise({
              try: () => frame.dragAndDrop(cmd.source, cmd.target),
              catch: (e) => new PageError({ operation: 'drag', cause: e }),
            })

            return ok(cmd.id, { dragged: true })
          })

        const switchFrame = (cmd: Command & { selector?: string; name?: string; url?: string }) =>
          Effect.gen(function* () {
            const page = yield* getPage

            if (cmd.selector) {
              const frameElement = yield* Effect.tryPromise({
                try: () => page.$(cmd.selector!),
                catch: () => new FrameError({ reason: `Failed to find frame: ${cmd.selector}` }),
              })

              if (!frameElement) {
                return yield* Effect.fail(new FrameError({ reason: `Frame not found: ${cmd.selector}` }))
              }

              const frame = yield* Effect.tryPromise({
                try: () => frameElement.contentFrame(),
                catch: () => new FrameError({ reason: `Element is not a frame: ${cmd.selector}` }),
              })

              if (!frame) {
                return yield* Effect.fail(
                  new FrameError({ reason: `Element is not a frame: ${cmd.selector}` })
                )
              }

              yield* Ref.update(state, (s) => ({ ...s, activeFrame: frame }))
            } else if (cmd.name) {
              const frame = page.frame({ name: cmd.name })
              if (!frame) {
                return yield* Effect.fail(
                  new FrameError({ reason: `Frame not found with name: ${cmd.name}` })
                )
              }
              yield* Ref.update(state, (s) => ({ ...s, activeFrame: frame }))
            } else if (cmd.url) {
              const frame = page.frame({ url: cmd.url })
              if (!frame) {
                return yield* Effect.fail(
                  new FrameError({ reason: `Frame not found with URL: ${cmd.url}` })
                )
              }
              yield* Ref.update(state, (s) => ({ ...s, activeFrame: frame }))
            }

            return ok(cmd.id, { switched: true })
          })

        const mainframe = (cmd: Command) =>
          Effect.gen(function* () {
            yield* Ref.update(state, (s) => ({ ...s, activeFrame: null }))
            return ok(cmd.id, { switched: true })
          })

        const back = (cmd: Command) =>
          Effect.gen(function* () {
            const page = yield* getPage

            yield* Effect.tryPromise({
              try: () => page.goBack(),
              catch: (e) => new PageError({ operation: 'back', cause: e }),
            })

            return ok(cmd.id, { url: page.url() })
          })

        const forward = (cmd: Command) =>
          Effect.gen(function* () {
            const page = yield* getPage

            yield* Effect.tryPromise({
              try: () => page.goForward(),
              catch: (e) => new PageError({ operation: 'forward', cause: e }),
            })

            return ok(cmd.id, { url: page.url() })
          })

        const reload = (cmd: Command) =>
          Effect.gen(function* () {
            const page = yield* getPage

            yield* Effect.tryPromise({
              try: () => page.reload(),
              catch: (e) => new PageError({ operation: 'reload', cause: e }),
            })

            return ok(cmd.id, { url: page.url() })
          })

        const url = (cmd: Command) =>
          Effect.gen(function* () {
            const page = yield* getPage
            return ok(cmd.id, { url: page.url() })
          })

        const title = (cmd: Command) =>
          Effect.gen(function* () {
            const page = yield* getPage

            const t = yield* Effect.tryPromise({
              try: () => page.title(),
              catch: (e) => new PageError({ operation: 'title', cause: e }),
            })

            return ok(cmd.id, { title: t })
          })

        const getAttribute = (cmd: Command & { selector: string; attribute: string }) =>
          Effect.gen(function* () {
            const locator = yield* getLocator(cmd.selector)

            const value = yield* Effect.tryPromise({
              try: () => locator.getAttribute(cmd.attribute),
              catch: (e) =>
                new ElementError({ selector: cmd.selector, operation: 'getAttribute', cause: e }),
            })

            return ok(cmd.id, { value })
          })

        const getText = (cmd: Command & { selector: string }) =>
          Effect.gen(function* () {
            const locator = yield* getLocator(cmd.selector)

            const text = yield* Effect.tryPromise({
              try: () => locator.textContent(),
              catch: (e) => new ElementError({ selector: cmd.selector, operation: 'getText', cause: e }),
            })

            return ok(cmd.id, { text })
          })

        const isVisible = (cmd: Command & { selector: string }) =>
          Effect.gen(function* () {
            const locator = yield* getLocator(cmd.selector)

            const visible = yield* Effect.tryPromise({
              try: () => locator.isVisible(),
              catch: (e) =>
                new ElementError({ selector: cmd.selector, operation: 'isVisible', cause: e }),
            })

            return ok(cmd.id, { visible })
          })

        const isEnabled = (cmd: Command & { selector: string }) =>
          Effect.gen(function* () {
            const locator = yield* getLocator(cmd.selector)

            const enabled = yield* Effect.tryPromise({
              try: () => locator.isEnabled(),
              catch: (e) =>
                new ElementError({ selector: cmd.selector, operation: 'isEnabled', cause: e }),
            })

            return ok(cmd.id, { enabled })
          })

        const isChecked = (cmd: Command & { selector: string }) =>
          Effect.gen(function* () {
            const locator = yield* getLocator(cmd.selector)

            const checked = yield* Effect.tryPromise({
              try: () => locator.isChecked(),
              catch: (e) =>
                new ElementError({ selector: cmd.selector, operation: 'isChecked', cause: e }),
            })

            return ok(cmd.id, { checked })
          })

        const count = (cmd: Command & { selector: string }) =>
          Effect.gen(function* () {
            const locator = yield* getLocator(cmd.selector)

            const c = yield* Effect.tryPromise({
              try: () => locator.count(),
              catch: (e) => new ElementError({ selector: cmd.selector, operation: 'count', cause: e }),
            })

            return ok(cmd.id, { count: c })
          })

        const boundingBox = (cmd: Command & { selector: string }) =>
          Effect.gen(function* () {
            const locator = yield* getLocator(cmd.selector)

            const box = yield* Effect.tryPromise({
              try: () => locator.boundingBox(),
              catch: (e) =>
                new ElementError({ selector: cmd.selector, operation: 'boundingBox', cause: e }),
            })

            return ok(cmd.id, { box })
          })

        const tabNew = (cmd: Command) =>
          Effect.gen(function* () {
            const context = yield* getContext
            const page = yield* Effect.tryPromise({
              try: () => context.newPage(),
              catch: () => new BrowserNotLaunchedError({}),
            })

            setupPageTracking(page)

            const newState = yield* Ref.updateAndGet(state, (s) => ({
              ...s,
              pages: [...s.pages, page],
              activePageIndex: s.pages.length,
            }))

            return ok(cmd.id, { index: newState.activePageIndex, total: newState.pages.length })
          })

        const tabList = (cmd: Command) =>
          Effect.gen(function* () {
            const s = yield* Ref.get(state)

            if (s.pages.length === 0) {
              return yield* Effect.fail(new BrowserNotLaunchedError({}))
            }

            const tabs = yield* Effect.all(
              s.pages.map((page, index) =>
                Effect.tryPromise({
                  try: async () => ({
                    index,
                    url: page.url(),
                    title: await page.title(),
                    active: index === s.activePageIndex,
                  }),
                  catch: (e) =>
                    new TabError({ reason: `Failed to get tab info for index ${index}: ${e}` }),
                })
              )
            )

            return ok(cmd.id, { tabs, active: tabs.findIndex((t) => t.active) })
          })

        const tabSwitch = (cmd: Command & { index: number }) =>
          Effect.gen(function* () {
            const s = yield* Ref.get(state)

            if (s.pages.length === 0) {
              return yield* Effect.fail(new BrowserNotLaunchedError({}))
            }

            if (cmd.index < 0 || cmd.index >= s.pages.length) {
              return yield* Effect.fail(
                new TabError({
                  reason: `Invalid tab index: ${cmd.index}. Available: 0-${s.pages.length - 1}`,
                })
              )
            }

            yield* Ref.update(state, (st) => ({ ...st, activePageIndex: cmd.index }))

            const page = s.pages[cmd.index]
            const t = yield* Effect.tryPromise({
              try: () => page.title(),
              catch: () => new PageError({ operation: 'get title' }),
            })

            return ok(cmd.id, { index: cmd.index, url: page.url(), title: t })
          })

        const tabClose = (cmd: Command & { index?: number }) =>
          Effect.gen(function* () {
            const s = yield* Ref.get(state)
            const targetIndex = cmd.index ?? s.activePageIndex

            if (s.pages.length === 0) {
              return yield* Effect.fail(new BrowserNotLaunchedError({}))
            }

            if (targetIndex < 0 || targetIndex >= s.pages.length) {
              return yield* Effect.fail(new TabError({ reason: `Invalid tab index: ${targetIndex}` }))
            }

            if (s.pages.length === 1) {
              return yield* Effect.fail(
                new TabError({ reason: 'Cannot close the last tab. Use close to close the browser.' })
              )
            }

            const page = s.pages[targetIndex]
            yield* Effect.tryPromise({
              try: () => page.close(),
              catch: (e) => new TabError({ reason: `Failed to close tab ${targetIndex}: ${e}` }),
            })

            const newPages = s.pages.filter((_, i) => i !== targetIndex)
            let newActiveIndex = s.activePageIndex
            if (newActiveIndex >= newPages.length) {
              newActiveIndex = newPages.length - 1
            } else if (newActiveIndex > targetIndex) {
              newActiveIndex--
            }

            yield* Ref.update(state, (st) => ({
              ...st,
              pages: newPages,
              activePageIndex: newActiveIndex,
            }))

            return ok(cmd.id, { closed: targetIndex, remaining: newPages.length })
          })

        const windowNew = (cmd: Command & { viewport?: { width: number; height: number } }) =>
          Effect.gen(function* () {
            const s = yield* Ref.get(state)

            if (!s.browser && s.contexts.length > 0) {
              const context = s.contexts[0]
              const page = yield* Effect.tryPromise({
                try: () => context.newPage(),
                catch: (e) => new LaunchError({ reason: 'Failed to create page', cause: e }),
              })

              setupPageTracking(page)

              const newState = yield* Ref.updateAndGet(state, (st) => ({
                ...st,
                pages: [...st.pages, page],
                activePageIndex: st.pages.length,
              }))

              return ok(cmd.id, { index: newState.activePageIndex, total: newState.pages.length })
            }

            if (!s.browser) {
              return yield* Effect.fail(new BrowserNotLaunchedError({}))
            }

            const context = yield* Effect.tryPromise({
              try: () =>
                s.browser!.newContext({
                  viewport: cmd.viewport ?? { width: 1280, height: 720 },
                }),
              catch: (e) => new LaunchError({ reason: 'Failed to create context', cause: e }),
            })

            context.setDefaultTimeout(10000)

            const page = yield* Effect.tryPromise({
              try: () => context.newPage(),
              catch: (e) => new LaunchError({ reason: 'Failed to create page', cause: e }),
            })

            setupPageTracking(page)

            const newState = yield* Ref.updateAndGet(state, (st) => ({
              ...st,
              contexts: [...st.contexts, context],
              pages: [...st.pages, page],
              activePageIndex: st.pages.length,
            }))

            return ok(cmd.id, { index: newState.activePageIndex, total: newState.pages.length })
          })

        const console_ = (cmd: Command & { clear?: boolean }) =>
          Effect.gen(function* () {
            if (cmd.clear) {
              yield* Ref.update(state, (s) => ({ ...s, consoleMessages: [] }))
              return ok(cmd.id, { cleared: true })
            }

            const s = yield* Ref.get(state)
            return ok(cmd.id, { messages: s.consoleMessages })
          })

        const errors = (cmd: Command & { clear?: boolean }) =>
          Effect.gen(function* () {
            if (cmd.clear) {
              yield* Ref.update(state, (s) => ({ ...s, pageErrors: [] }))
              return ok(cmd.id, { cleared: true })
            }

            const s = yield* Ref.get(state)
            return ok(cmd.id, { errors: s.pageErrors })
          })

        const cookiesGet = (cmd: Command & { urls?: string[] }) =>
          Effect.gen(function* () {
            const context = yield* getContext

            const cookies = yield* Effect.tryPromise({
              try: () => context.cookies(cmd.urls),
              catch: (e) => new PageError({ operation: 'cookies_get', cause: e }),
            })

            return ok(cmd.id, { cookies })
          })

        const cookiesSet = (cmd: Command & { cookies: Parameters<BrowserContext['addCookies']>[0] }) =>
          Effect.gen(function* () {
            const context = yield* getContext

            yield* Effect.tryPromise({
              try: () => context.addCookies(cmd.cookies),
              catch: (e) => new PageError({ operation: 'cookies_set', cause: e }),
            })

            return ok(cmd.id, { set: true })
          })

        const cookiesClear = (cmd: Command) =>
          Effect.gen(function* () {
            const context = yield* getContext

            yield* Effect.tryPromise({
              try: () => context.clearCookies(),
              catch: (e) => new PageError({ operation: 'cookies_clear', cause: e }),
            })

            return ok(cmd.id, { cleared: true })
          })

        const storageGet = (cmd: Command & { type: 'local' | 'session'; key?: string }) =>
          Effect.gen(function* () {
            const page = yield* getPage
            const storageType = cmd.type === 'local' ? 'localStorage' : 'sessionStorage'

            if (cmd.key) {
              const value = yield* Effect.tryPromise({
                try: () => page.evaluate(`${storageType}.getItem(${JSON.stringify(cmd.key)})`),
                catch: (e) => new PageError({ operation: 'storage_get', cause: e }),
              })
              return ok(cmd.id, { key: cmd.key, value })
            } else {
              const data = yield* Effect.tryPromise({
                try: () =>
                  page.evaluate(`
                  (() => {
                    const storage = ${storageType};
                    const result = {};
                    for (let i = 0; i < storage.length; i++) {
                      const key = storage.key(i);
                      if (key) result[key] = storage.getItem(key);
                    }
                    return result;
                  })()
                `),
                catch: (e) => new PageError({ operation: 'storage_get', cause: e }),
              })
              return ok(cmd.id, { data })
            }
          })

        const storageSet = (cmd: Command & { type: 'local' | 'session'; key: string; value: string }) =>
          Effect.gen(function* () {
            const page = yield* getPage
            const storageType = cmd.type === 'local' ? 'localStorage' : 'sessionStorage'

            yield* Effect.tryPromise({
              try: () =>
                page.evaluate(
                  `${storageType}.setItem(${JSON.stringify(cmd.key)}, ${JSON.stringify(cmd.value)})`
                ),
              catch: (e) => new PageError({ operation: 'storage_set', cause: e }),
            })

            return ok(cmd.id, { set: true })
          })

        const storageClear = (cmd: Command & { type: 'local' | 'session' }) =>
          Effect.gen(function* () {
            const page = yield* getPage
            const storageType = cmd.type === 'local' ? 'localStorage' : 'sessionStorage'

            yield* Effect.tryPromise({
              try: () => page.evaluate(`${storageType}.clear()`),
              catch: (e) => new PageError({ operation: 'storage_clear', cause: e }),
            })

            return ok(cmd.id, { cleared: true })
          })

        const pdf = (cmd: Command & { path: string; format?: string }) =>
          Effect.gen(function* () {
            const page = yield* getPage

            yield* Effect.tryPromise({
              try: () => page.pdf({ path: cmd.path, format: (cmd.format as 'Letter') ?? 'Letter' }),
              catch: (e) => new PageError({ operation: 'pdf', cause: e }),
            })

            return ok(cmd.id, { path: cmd.path })
          })

        const traceStart = (cmd: Command & { screenshots?: boolean; snapshots?: boolean }) =>
          Effect.gen(function* () {
            const context = yield* getContext

            yield* Effect.tryPromise({
              try: () =>
                context.tracing.start({
                  screenshots: cmd.screenshots ?? true,
                  snapshots: cmd.snapshots ?? true,
                }),
              catch: (e) => new PageError({ operation: 'trace_start', cause: e }),
            })

            return ok(cmd.id, { started: true })
          })

        const traceStop = (cmd: Command & { path: string }) =>
          Effect.gen(function* () {
            const context = yield* getContext

            yield* Effect.tryPromise({
              try: () => context.tracing.stop({ path: cmd.path }),
              catch: (e) => new PageError({ operation: 'trace_stop', cause: e }),
            })

            return ok(cmd.id, { path: cmd.path })
          })

        // =====================================================================
        // Command dispatcher
        // =====================================================================

        const handlers: Record<string, (cmd: any) => Effect.Effect<Response, PlaywrightError>> = {
          launch,
          close,
          navigate,
          click,
          type,
          fill,
          press,
          screenshot,
          snapshot,
          evaluate,
          wait,
          scroll,
          select,
          hover,
          content,
          check,
          uncheck,
          upload,
          dblclick,
          focus,
          drag,
          frame: switchFrame,
          mainframe,
          back,
          forward,
          reload,
          url,
          title,
          getattribute: getAttribute,
          gettext: getText,
          isvisible: isVisible,
          isenabled: isEnabled,
          ischecked: isChecked,
          count,
          boundingbox: boundingBox,
          tab_new: tabNew,
          tab_list: tabList,
          tab_switch: tabSwitch,
          tab_close: tabClose,
          window_new: windowNew,
          console: console_,
          errors,
          cookies_get: cookiesGet,
          cookies_set: cookiesSet,
          cookies_clear: cookiesClear,
          storage_get: storageGet,
          storage_set: storageSet,
          storage_clear: storageClear,
          pdf,
          trace_start: traceStart,
          trace_stop: traceStop,
        }

        return PlaywrightService.of({
          executeCommand: (command: Command) =>
            Effect.gen(function* () {
              const handler = handlers[command.action]

              if (!handler) {
                return err(command.id, `Unknown action: ${command.action}`)
              }

              return yield* handler(command).pipe(
                Effect.catchAll((error: PlaywrightError) =>
                  Effect.succeed(err(command.id, error.message))
                )
              )
            }),
        })
      })
    )

  /**
   * Test layer with mock responses
   */
  static Test = (mockResponses: (cmd: Command) => Response) =>
    Layer.succeed(
      PlaywrightService,
      PlaywrightService.of({
        executeCommand: (command) => Effect.succeed(mockResponses(command)),
      })
    )
}

/** Helper to create error responses (exported for server.ts) */
export const errorResponse = err
