/**
 * BrowserService - Stateless Effect service for browser automation via CDP
 *
 * Connects directly to Chrome via chromium.connectOverCDP() - no daemon needed.
 * Each operation connects, executes, and disconnects.
 */

import { Context, Effect, Layer, Schema } from "effect"
import {
  chromium,
  type Browser,
  type Page,
  type BrowserContext,
} from "playwright-core"
import * as os from "node:os"
import { execSync, spawn } from "node:child_process"
import {
  type RefMap,
  type SnapshotOptions,
  getEnhancedSnapshot,
  getSnapshotStats,
  parseRef,
} from "./snapshot.js"

// ─────────────────────────────────────────────────────────────────────────────
// Constants
// ─────────────────────────────────────────────────────────────────────────────

const SCRAPING_DIR = `${os.homedir()}/.cache/browser-tools`
const CDP_URL = "http://localhost:9222"

// ─────────────────────────────────────────────────────────────────────────────
// Errors
// ─────────────────────────────────────────────────────────────────────────────

export class ConnectionError extends Schema.TaggedError<ConnectionError>()(
  "ConnectionError",
  { message: Schema.String }
) {}

export class NavigationError extends Schema.TaggedError<NavigationError>()(
  "NavigationError",
  { url: Schema.String, message: Schema.String }
) {}

export class EvaluationError extends Schema.TaggedError<EvaluationError>()(
  "EvaluationError",
  { message: Schema.String }
) {}

export class ElementError extends Schema.TaggedError<ElementError>()(
  "ElementError",
  { selector: Schema.String, operation: Schema.String, message: Schema.String }
) {}

export class ScreenshotError extends Schema.TaggedError<ScreenshotError>()(
  "ScreenshotError",
  { message: Schema.String }
) {}

export type BrowserError =
  | ConnectionError
  | NavigationError
  | EvaluationError
  | ElementError
  | ScreenshotError

// ─────────────────────────────────────────────────────────────────────────────
// Result Types
// ─────────────────────────────────────────────────────────────────────────────

export interface NavigateResult {
  url: string
  title: string
}

export interface SnapshotResult {
  tree: string
  refs: RefMap
  stats: {
    lines: number
    chars: number
    tokens: number
    refs: number
    interactive: number
  }
}

export interface ScreenshotResult {
  path: string
}

export interface TabInfo {
  index: number
  url: string
  title: string
  active: boolean
}

// ─────────────────────────────────────────────────────────────────────────────
// Service Interface
// ─────────────────────────────────────────────────────────────────────────────

export interface BrowserServiceImpl {
  // Chrome lifecycle
  readonly startChrome: (useProfile: boolean) => Effect.Effect<void, ConnectionError>
  readonly stopChrome: () => Effect.Effect<void>

  // Navigation (ConnectionError from connect + specific error)
  readonly navigate: (url: string, waitUntil?: "load" | "domcontentloaded" | "networkidle") => Effect.Effect<NavigateResult, ConnectionError | NavigationError>
  readonly back: () => Effect.Effect<void, ConnectionError | NavigationError>
  readonly forward: () => Effect.Effect<void, ConnectionError | NavigationError>
  readonly reload: () => Effect.Effect<void, ConnectionError | NavigationError>

  // Content
  readonly snapshot: (options?: SnapshotOptions) => Effect.Effect<SnapshotResult, ConnectionError>
  readonly screenshot: (options?: { path?: string; fullPage?: boolean; selector?: string }) => Effect.Effect<ScreenshotResult, ConnectionError | ScreenshotError>
  readonly content: (selector?: string) => Effect.Effect<string, ConnectionError>
  readonly evaluate: <T>(script: string) => Effect.Effect<T, ConnectionError | EvaluationError>

  // Actions (ConnectionError from connect + ElementError from operation)
  readonly click: (selector: string) => Effect.Effect<void, ConnectionError | ElementError>
  readonly fill: (selector: string, value: string) => Effect.Effect<void, ConnectionError | ElementError>
  readonly type: (selector: string, text: string, options?: { delay?: number; clear?: boolean }) => Effect.Effect<void, ConnectionError | ElementError>
  readonly hover: (selector: string) => Effect.Effect<void, ConnectionError | ElementError>
  readonly check: (selector: string) => Effect.Effect<void, ConnectionError | ElementError>
  readonly uncheck: (selector: string) => Effect.Effect<void, ConnectionError | ElementError>
  readonly press: (key: string, selector?: string) => Effect.Effect<void, ConnectionError | ElementError>
  readonly select: (selector: string, values: string | string[]) => Effect.Effect<void, ConnectionError | ElementError>
  readonly scroll: (options: { direction?: "up" | "down" | "left" | "right"; amount?: number; selector?: string; x?: number; y?: number }) => Effect.Effect<void, ConnectionError | ElementError>

  // Tabs
  readonly tabList: () => Effect.Effect<TabInfo[], ConnectionError>
  readonly tabNew: () => Effect.Effect<number, ConnectionError>
  readonly tabSwitch: (index: number) => Effect.Effect<void, ConnectionError>
  readonly tabClose: (index?: number) => Effect.Effect<void, ConnectionError>

  // Utilities
  readonly wait: (selector: string, options?: { timeout?: number; state?: "attached" | "detached" | "visible" | "hidden" }) => Effect.Effect<void, ConnectionError | ElementError>
  readonly getUrl: () => Effect.Effect<string, ConnectionError>
  readonly getTitle: () => Effect.Effect<string, ConnectionError>
  readonly getText: (selector: string) => Effect.Effect<string, ConnectionError | ElementError>
}

export class BrowserService extends Context.Tag("BrowserService")<
  BrowserService,
  BrowserServiceImpl
>() {}

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

// Stored ref map from last snapshot (for @ref resolution)
let currentRefMap: RefMap = {}

const connect = (): Effect.Effect<Browser, ConnectionError> =>
  Effect.tryPromise({
    try: () => chromium.connectOverCDP(CDP_URL),
    catch: (e) => new ConnectionError({ message: `Could not connect to Chrome on ${CDP_URL}: ${e}` }),
  })

const withBrowser = <T, E>(
  fn: (browser: Browser, context: BrowserContext, page: Page) => Effect.Effect<T, E>
): Effect.Effect<T, ConnectionError | E> =>
  Effect.gen(function* () {
    const browser = yield* connect()
    const contexts = browser.contexts()
    const context = contexts[0] ?? (yield* Effect.promise(() => browser.newContext()))
    const pages = context.pages()
    const page = pages.at(-1) ?? (yield* Effect.promise(() => context.newPage()))

    const result = yield* fn(browser, context, page)
    yield* Effect.promise(() => browser.close())
    return result
  })

const resolveSelector = (selector: string): string => {
  const ref = parseRef(selector)
  if (ref && currentRefMap[ref]) {
    const refInfo = currentRefMap[ref]
    return refInfo.selector
  }
  return selector
}

// ─────────────────────────────────────────────────────────────────────────────
// Live Implementation
// ─────────────────────────────────────────────────────────────────────────────

export const BrowserServiceLive = Layer.succeed(
  BrowserService,
  {
    // ─────────────────────────────────────────────────────────────────────────
    // Chrome Lifecycle
    // ─────────────────────────────────────────────────────────────────────────

    startChrome: (useProfile) =>
      Effect.gen(function* () {
        // Check if already running
        const running = yield* Effect.promise(async () => {
          try {
            const b = await chromium.connectOverCDP(CDP_URL)
            await b.close()
            return true
          } catch {
            return false
          }
        })

        if (running) return

        // Setup directory using Node.js APIs
        try {
          execSync(`mkdir -p "${SCRAPING_DIR}"`, { stdio: "ignore" })
          execSync(`rm -f "${SCRAPING_DIR}/SingletonLock" "${SCRAPING_DIR}/SingletonSocket" "${SCRAPING_DIR}/SingletonCookie"`, { stdio: "ignore" })
        } catch {
          // Ignore errors
        }

        // Sync profile if requested
        if (useProfile) {
          const chromeProfile = `${os.homedir()}/Library/Application Support/Google/Chrome/`
          try {
            execSync(
              `rsync -a --delete \
                --exclude='SingletonLock' \
                --exclude='SingletonSocket' \
                --exclude='SingletonCookie' \
                --exclude='*/Sessions/*' \
                --exclude='*/Current Session' \
                --exclude='*/Current Tabs' \
                --exclude='*/Last Session' \
                --exclude='*/Last Tabs' \
                "${chromeProfile}" "${SCRAPING_DIR}/"`,
              { stdio: "pipe" }
            )
          } catch {
            // Ignore rsync errors
          }
        }

        // Start Chrome using Node.js spawn
        const proc = spawn(
          "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
          [
            "--remote-debugging-port=9222",
            `--user-data-dir=${SCRAPING_DIR}`,
            "--no-first-run",
            "--no-default-browser-check",
          ],
          { detached: true, stdio: "ignore" }
        )
        proc.unref()

        // Wait for ready
        for (let i = 0; i < 30; i++) {
          const ready = yield* Effect.promise(async () => {
            try {
              const b = await chromium.connectOverCDP(CDP_URL)
              await b.close()
              return true
            } catch {
              return false
            }
          })
          if (ready) return
          yield* Effect.sleep("500 millis")
        }

        yield* Effect.fail(new ConnectionError({ message: "Failed to start Chrome after 15 seconds" }))
      }),

    stopChrome: () =>
      Effect.sync(() => {
        try {
          execSync(`pkill -f "remote-debugging-port=9222"`, { stdio: "ignore" })
        } catch {
          // Process may not exist
        }
      }),

    // ─────────────────────────────────────────────────────────────────────────
    // Navigation
    // ─────────────────────────────────────────────────────────────────────────

    navigate: (url, waitUntil = "domcontentloaded") =>
      withBrowser((_browser, _context, page) =>
        Effect.gen(function* () {
          yield* Effect.tryPromise({
            try: () => page.goto(url, { waitUntil }),
            catch: (e) => new NavigationError({ url, message: String(e) }),
          })
          const title = yield* Effect.promise(() => page.title())
          return { url: page.url(), title }
        })
      ),

    back: () =>
      withBrowser((_browser, _context, page) =>
        Effect.tryPromise({
          try: () => page.goBack(),
          catch: (e) => new NavigationError({ url: "back", message: String(e) }),
        }).pipe(Effect.asVoid)
      ),

    forward: () =>
      withBrowser((_browser, _context, page) =>
        Effect.tryPromise({
          try: () => page.goForward(),
          catch: (e) => new NavigationError({ url: "forward", message: String(e) }),
        }).pipe(Effect.asVoid)
      ),

    reload: () =>
      withBrowser((_browser, _context, page) =>
        Effect.tryPromise({
          try: () => page.reload(),
          catch: (e) => new NavigationError({ url: "reload", message: String(e) }),
        }).pipe(Effect.asVoid)
      ),

    // ─────────────────────────────────────────────────────────────────────────
    // Content
    // ─────────────────────────────────────────────────────────────────────────

    snapshot: (options) =>
      withBrowser((_browser, _context, page) =>
        Effect.gen(function* () {
          const { tree, refs } = yield* Effect.promise(() =>
            getEnhancedSnapshot(page, options)
          )
          currentRefMap = refs
          const stats = getSnapshotStats(tree, refs)
          return { tree, refs, stats }
        })
      ),

    screenshot: (options) =>
      withBrowser((_browser, _context, page) =>
        Effect.gen(function* () {
          const path = options?.path ?? `/tmp/screenshot-${Date.now()}.png`
          yield* Effect.tryPromise({
            try: async () => {
              if (options?.selector) {
                await page.locator(options.selector).screenshot({ path })
              } else {
                await page.screenshot({ path, fullPage: options?.fullPage })
              }
            },
            catch: (e) => new ScreenshotError({ message: String(e) }),
          })
          return { path }
        })
      ),

    content: (selector) =>
      withBrowser((_browser, _context, page) =>
        Effect.promise(async () => {
          if (selector) {
            return page.locator(selector).innerHTML()
          }
          return page.content()
        })
      ),

    evaluate: <T>(script: string) =>
      withBrowser((_browser, _context, page) =>
        Effect.tryPromise({
          try: () => page.evaluate(script) as Promise<T>,
          catch: (e) => new EvaluationError({ message: String(e) }),
        })
      ),

    // ─────────────────────────────────────────────────────────────────────────
    // Actions
    // ─────────────────────────────────────────────────────────────────────────

    click: (selector) =>
      withBrowser((_browser, _context, page) =>
        Effect.tryPromise({
          try: async () => {
            const resolved = resolveSelector(selector)
            if (resolved.startsWith("getByRole")) {
              // eslint-disable-next-line no-eval
              await eval(`page.${resolved}`).click()
            } else {
              await page.click(selector)
            }
          },
          catch: (e) => new ElementError({ selector, operation: "click", message: String(e) }),
        })
      ),

    fill: (selector, value) =>
      withBrowser((_browser, _context, page) =>
        Effect.tryPromise({
          try: async () => {
            const resolved = resolveSelector(selector)
            if (resolved.startsWith("getByRole")) {
              // eslint-disable-next-line no-eval
              await eval(`page.${resolved}`).fill(value)
            } else {
              await page.fill(selector, value)
            }
          },
          catch: (e) => new ElementError({ selector, operation: "fill", message: String(e) }),
        })
      ),

    type: (selector, text, options) =>
      withBrowser((_browser, _context, page) =>
        Effect.tryPromise({
          try: async () => {
            if (options?.clear) {
              await page.fill(selector, "")
            }
            await page.type(selector, text, { delay: options?.delay })
          },
          catch: (e) => new ElementError({ selector, operation: "type", message: String(e) }),
        })
      ),

    hover: (selector) =>
      withBrowser((_browser, _context, page) =>
        Effect.tryPromise({
          try: () => page.hover(selector),
          catch: (e) => new ElementError({ selector, operation: "hover", message: String(e) }),
        })
      ),

    check: (selector) =>
      withBrowser((_browser, _context, page) =>
        Effect.tryPromise({
          try: () => page.check(selector),
          catch: (e) => new ElementError({ selector, operation: "check", message: String(e) }),
        })
      ),

    uncheck: (selector) =>
      withBrowser((_browser, _context, page) =>
        Effect.tryPromise({
          try: () => page.uncheck(selector),
          catch: (e) => new ElementError({ selector, operation: "uncheck", message: String(e) }),
        })
      ),

    press: (key, selector) =>
      withBrowser((_browser, _context, page) =>
        Effect.tryPromise({
          try: async () => {
            if (selector) {
              await page.press(selector, key)
            } else {
              await page.keyboard.press(key)
            }
          },
          catch: (e) => new ElementError({ selector: selector ?? "keyboard", operation: "press", message: String(e) }),
        })
      ),

    select: (selector, values) =>
      withBrowser((_browser, _context, page) =>
        Effect.tryPromise({
          try: () => page.selectOption(selector, values),
          catch: (e) => new ElementError({ selector, operation: "select", message: String(e) }),
        }).pipe(Effect.asVoid)
      ),

    scroll: (options) =>
      withBrowser((_browser, _context, page) =>
        Effect.tryPromise({
          try: async () => {
            if (options.x !== undefined || options.y !== undefined) {
              await page.evaluate(
                `window.scrollTo(${options.x ?? "window.scrollX"}, ${options.y ?? "window.scrollY"})`
              )
            } else if (options.direction) {
              const amount = options.amount ?? 400
              const deltaX = options.direction === "left" ? -amount : options.direction === "right" ? amount : 0
              const deltaY = options.direction === "up" ? -amount : options.direction === "down" ? amount : 0

              if (options.selector) {
                await page.locator(options.selector).evaluate(
                  (el, { dx, dy }) => el.scrollBy(dx, dy),
                  { dx: deltaX, dy: deltaY }
                )
              } else {
                await page.evaluate(`window.scrollBy(${deltaX}, ${deltaY})`)
              }
            }
          },
          catch: (e) => new ElementError({ selector: options.selector ?? "window", operation: "scroll", message: String(e) }),
        })
      ),

    // ─────────────────────────────────────────────────────────────────────────
    // Tabs
    // ─────────────────────────────────────────────────────────────────────────

    tabList: () =>
      withBrowser((_browser, context, page) =>
        Effect.gen(function* () {
          const pages = context.pages()
          const activePage = page
          const tabs: TabInfo[] = []

          for (let i = 0; i < pages.length; i++) {
            const p = pages[i]
            tabs.push({
              index: i,
              url: p.url(),
              title: yield* Effect.promise(() => p.title()),
              active: p === activePage,
            })
          }

          return tabs
        })
      ),

    tabNew: () =>
      withBrowser((_browser, context, _page) =>
        Effect.gen(function* () {
          yield* Effect.promise(() => context.newPage())
          return context.pages().length - 1
        })
      ),

    tabSwitch: (index) =>
      withBrowser((_browser, context, _page) =>
        Effect.gen(function* () {
          const pages = context.pages()
          if (index < 0 || index >= pages.length) {
            yield* Effect.fail(new ConnectionError({ message: `Invalid tab index: ${index}` }))
          }
          yield* Effect.promise(() => pages[index].bringToFront())
        })
      ),

    tabClose: (index) =>
      withBrowser((_browser, context, _page) =>
        Effect.gen(function* () {
          const pages = context.pages()
          const targetIndex = index ?? pages.length - 1
          if (targetIndex < 0 || targetIndex >= pages.length) {
            yield* Effect.fail(new ConnectionError({ message: `Invalid tab index: ${targetIndex}` }))
          }
          yield* Effect.promise(() => pages[targetIndex].close())
        })
      ),

    // ─────────────────────────────────────────────────────────────────────────
    // Utilities
    // ─────────────────────────────────────────────────────────────────────────

    wait: (selector, options) =>
      withBrowser((_browser, _context, page) =>
        Effect.tryPromise({
          try: () =>
            page.waitForSelector(selector, {
              timeout: options?.timeout,
              state: options?.state,
            }),
          catch: (e) => new ElementError({ selector, operation: "wait", message: String(e) }),
        }).pipe(Effect.asVoid)
      ),

    getUrl: () =>
      withBrowser((_browser, _context, page) =>
        Effect.succeed(page.url())
      ),

    getTitle: () =>
      withBrowser((_browser, _context, page) =>
        Effect.promise(() => page.title())
      ),

    getText: (selector) =>
      withBrowser((_browser, _context, page) =>
        Effect.tryPromise({
          try: () => page.locator(selector).innerText(),
          catch: (e) => new ElementError({ selector, operation: "getText", message: String(e) }),
        })
      ),
  } satisfies BrowserServiceImpl
)

// ─────────────────────────────────────────────────────────────────────────────
// Test Layer
// ─────────────────────────────────────────────────────────────────────────────

export const BrowserServiceTest = (impl: Partial<BrowserServiceImpl>) =>
  Layer.succeed(BrowserService, {
    startChrome: () => Effect.void,
    stopChrome: () => Effect.void,
    navigate: () => Effect.succeed({ url: "test://", title: "Test" }),
    back: () => Effect.void,
    forward: () => Effect.void,
    reload: () => Effect.void,
    snapshot: () => Effect.succeed({ tree: "", refs: {}, stats: { lines: 0, chars: 0, tokens: 0, refs: 0, interactive: 0 } }),
    screenshot: () => Effect.succeed({ path: "/tmp/test.png" }),
    content: () => Effect.succeed("<html></html>"),
    evaluate: () => Effect.succeed(null as never),
    click: () => Effect.void,
    fill: () => Effect.void,
    type: () => Effect.void,
    hover: () => Effect.void,
    check: () => Effect.void,
    uncheck: () => Effect.void,
    press: () => Effect.void,
    select: () => Effect.void,
    scroll: () => Effect.void,
    tabList: () => Effect.succeed([]),
    tabNew: () => Effect.succeed(0),
    tabSwitch: () => Effect.void,
    tabClose: () => Effect.void,
    wait: () => Effect.void,
    getUrl: () => Effect.succeed("test://"),
    getTitle: () => Effect.succeed("Test"),
    getText: () => Effect.succeed(""),
    ...impl,
  } satisfies BrowserServiceImpl)
