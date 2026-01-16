import { describe, expect, it } from "@effect/vitest"
import { Effect } from "effect"
import {
  BrowserService,
  BrowserServiceTest,
  ConnectionError,
  NavigationError,
  ElementError,
} from "../src/services/BrowserService.js"

describe("BrowserService", () => {
  describe("Chrome Lifecycle", () => {
    it.effect("startChrome succeeds when not running", () =>
      Effect.gen(function* () {
        const bs = yield* BrowserService
        yield* bs.startChrome(false)
      }).pipe(Effect.provide(BrowserServiceTest({})))
    )

    it.effect("stopChrome succeeds", () =>
      Effect.gen(function* () {
        const bs = yield* BrowserService
        yield* bs.stopChrome()
      }).pipe(Effect.provide(BrowserServiceTest({})))
    )
  })

  describe("Navigation", () => {
    it.effect("navigate returns url and title", () =>
      Effect.gen(function* () {
        const bs = yield* BrowserService
        const result = yield* bs.navigate("https://example.com")

        expect(result.url).toBe("https://example.com")
        expect(result.title).toBe("Example")
      }).pipe(
        Effect.provide(
          BrowserServiceTest({
            navigate: () =>
              Effect.succeed({ url: "https://example.com", title: "Example" }),
          })
        )
      )
    )

    it.effect("navigate with waitUntil option", () =>
      Effect.gen(function* () {
        const bs = yield* BrowserService
        const result = yield* bs.navigate("https://example.com", "networkidle")

        expect(result.url).toBe("https://example.com")
      }).pipe(
        Effect.provide(
          BrowserServiceTest({
            navigate: (url, waitUntil) =>
              Effect.succeed({ url, title: `Loaded with ${waitUntil}` }),
          })
        )
      )
    )

    it.effect("back navigates backward", () =>
      Effect.gen(function* () {
        const bs = yield* BrowserService
        yield* bs.back()
      }).pipe(Effect.provide(BrowserServiceTest({})))
    )

    it.effect("forward navigates forward", () =>
      Effect.gen(function* () {
        const bs = yield* BrowserService
        yield* bs.forward()
      }).pipe(Effect.provide(BrowserServiceTest({})))
    )

    it.effect("reload refreshes page", () =>
      Effect.gen(function* () {
        const bs = yield* BrowserService
        yield* bs.reload()
      }).pipe(Effect.provide(BrowserServiceTest({})))
    )
  })

  describe("Element Interactions", () => {
    it.effect("click succeeds", () =>
      Effect.gen(function* () {
        const bs = yield* BrowserService
        yield* bs.click("#submit-btn")
      }).pipe(Effect.provide(BrowserServiceTest({})))
    )

    it.effect("fill sets input value", () =>
      Effect.gen(function* () {
        const bs = yield* BrowserService
        yield* bs.fill("#email", "test@example.com")
      }).pipe(Effect.provide(BrowserServiceTest({})))
    )

    it.effect("type sends keystrokes", () =>
      Effect.gen(function* () {
        const bs = yield* BrowserService
        yield* bs.type("#search", "hello world", { delay: 50 })
      }).pipe(Effect.provide(BrowserServiceTest({})))
    )

    it.effect("hover over element", () =>
      Effect.gen(function* () {
        const bs = yield* BrowserService
        yield* bs.hover(".dropdown-trigger")
      }).pipe(Effect.provide(BrowserServiceTest({})))
    )

    it.effect("check checkbox", () =>
      Effect.gen(function* () {
        const bs = yield* BrowserService
        yield* bs.check("#terms")
      }).pipe(Effect.provide(BrowserServiceTest({})))
    )

    it.effect("uncheck checkbox", () =>
      Effect.gen(function* () {
        const bs = yield* BrowserService
        yield* bs.uncheck("#subscribe")
      }).pipe(Effect.provide(BrowserServiceTest({})))
    )

    it.effect("press key", () =>
      Effect.gen(function* () {
        const bs = yield* BrowserService
        yield* bs.press("Enter")
      }).pipe(Effect.provide(BrowserServiceTest({})))
    )

    it.effect("select option", () =>
      Effect.gen(function* () {
        const bs = yield* BrowserService
        yield* bs.select("#country", "US")
      }).pipe(Effect.provide(BrowserServiceTest({})))
    )
  })

  describe("Content", () => {
    it.effect("snapshot returns accessibility tree", () =>
      Effect.gen(function* () {
        const bs = yield* BrowserService
        const result = yield* bs.snapshot({ interactive: true })

        expect(result.tree).toContain("button")
        expect(result.stats.refs).toBe(2)
      }).pipe(
        Effect.provide(
          BrowserServiceTest({
            snapshot: () =>
              Effect.succeed({
                tree: '- document\n  - heading "Welcome"\n  - button "Submit"',
                refs: { e1: { selector: "heading", role: "heading", name: "Welcome" }, e2: { selector: "button", role: "button", name: "Submit" } },
                stats: { lines: 3, chars: 50, tokens: 13, refs: 2, interactive: 1 },
              }),
          })
        )
      )
    )

    it.effect("screenshot saves to path", () =>
      Effect.gen(function* () {
        const bs = yield* BrowserService
        const result = yield* bs.screenshot({ path: "/tmp/screenshot.png" })

        expect(result.path).toBe("/tmp/screenshot.png")
      }).pipe(
        Effect.provide(
          BrowserServiceTest({
            screenshot: (opts) => Effect.succeed({ path: opts?.path ?? "/tmp/default.png" }),
          })
        )
      )
    )

    it.effect("content returns HTML", () =>
      Effect.gen(function* () {
        const bs = yield* BrowserService
        const html = yield* bs.content()

        expect(html).toContain("<html>")
      }).pipe(
        Effect.provide(
          BrowserServiceTest({
            content: () => Effect.succeed("<html><body>Hello</body></html>"),
          })
        )
      )
    )

    it.effect("getUrl returns current URL", () =>
      Effect.gen(function* () {
        const bs = yield* BrowserService
        const url = yield* bs.getUrl()

        expect(url).toBe("https://example.com/page")
      }).pipe(
        Effect.provide(
          BrowserServiceTest({
            getUrl: () => Effect.succeed("https://example.com/page"),
          })
        )
      )
    )

    it.effect("getTitle returns page title", () =>
      Effect.gen(function* () {
        const bs = yield* BrowserService
        const title = yield* bs.getTitle()

        expect(title).toBe("Example Page Title")
      }).pipe(
        Effect.provide(
          BrowserServiceTest({
            getTitle: () => Effect.succeed("Example Page Title"),
          })
        )
      )
    )

    it.effect("getText returns element text", () =>
      Effect.gen(function* () {
        const bs = yield* BrowserService
        const text = yield* bs.getText(".btn-primary")

        expect(text).toBe("Button Label")
      }).pipe(
        Effect.provide(
          BrowserServiceTest({
            getText: () => Effect.succeed("Button Label"),
          })
        )
      )
    )

    it.effect("evaluate executes script", () =>
      Effect.gen(function* () {
        const bs = yield* BrowserService
        const result = yield* bs.evaluate<number>("document.querySelectorAll('a').length")

        expect(result).toBe(42)
      }).pipe(
        Effect.provide(
          BrowserServiceTest({
            evaluate: () => Effect.succeed(42 as never),
          })
        )
      )
    )
  })

  describe("Tab Management", () => {
    it.effect("tabList returns tabs", () =>
      Effect.gen(function* () {
        const bs = yield* BrowserService
        const tabs = yield* bs.tabList()

        expect(tabs).toHaveLength(2)
        expect(tabs[0].active).toBe(true)
      }).pipe(
        Effect.provide(
          BrowserServiceTest({
            tabList: () =>
              Effect.succeed([
                { index: 0, url: "https://example.com", title: "Example", active: true },
                { index: 1, url: "https://other.com", title: "Other", active: false },
              ]),
          })
        )
      )
    )

    it.effect("tabNew creates tab", () =>
      Effect.gen(function* () {
        const bs = yield* BrowserService
        const index = yield* bs.tabNew()

        expect(index).toBe(1)
      }).pipe(
        Effect.provide(
          BrowserServiceTest({
            tabNew: () => Effect.succeed(1),
          })
        )
      )
    )

    it.effect("tabSwitch changes active tab", () =>
      Effect.gen(function* () {
        const bs = yield* BrowserService
        yield* bs.tabSwitch(1)
      }).pipe(Effect.provide(BrowserServiceTest({})))
    )

    it.effect("tabClose closes tab", () =>
      Effect.gen(function* () {
        const bs = yield* BrowserService
        yield* bs.tabClose(0)
      }).pipe(Effect.provide(BrowserServiceTest({})))
    )
  })

  describe("Wait", () => {
    it.effect("wait for selector", () =>
      Effect.gen(function* () {
        const bs = yield* BrowserService
        yield* bs.wait(".loaded", { timeout: 5000, state: "visible" })
      }).pipe(Effect.provide(BrowserServiceTest({})))
    )
  })

  describe("Scroll", () => {
    it.effect("scroll with direction", () =>
      Effect.gen(function* () {
        const bs = yield* BrowserService
        yield* bs.scroll({ direction: "down", amount: 500 })
      }).pipe(Effect.provide(BrowserServiceTest({})))
    )

    it.effect("scroll with coordinates", () =>
      Effect.gen(function* () {
        const bs = yield* BrowserService
        yield* bs.scroll({ x: 0, y: 1000 })
      }).pipe(Effect.provide(BrowserServiceTest({})))
    )
  })

  describe("Error Handling", () => {
    it.effect("handles navigation error", () =>
      Effect.gen(function* () {
        const bs = yield* BrowserService
        const result = yield* bs.navigate("https://invalid.example").pipe(
          Effect.either
        )

        expect(result._tag).toBe("Left")
        if (result._tag === "Left") {
          expect(result.left._tag).toBe("NavigationError")
        }
      }).pipe(
        Effect.provide(
          BrowserServiceTest({
            navigate: (url) =>
              Effect.fail(new NavigationError({ url, message: "DNS resolution error" })),
          })
        )
      )
    )

    it.effect("handles element not found error", () =>
      Effect.gen(function* () {
        const bs = yield* BrowserService
        const result = yield* bs.click("#nonexistent").pipe(Effect.either)

        expect(result._tag).toBe("Left")
        if (result._tag === "Left") {
          expect(result.left._tag).toBe("ElementError")
        }
      }).pipe(
        Effect.provide(
          BrowserServiceTest({
            click: (selector) =>
              Effect.fail(
                new ElementError({
                  selector,
                  operation: "click",
                  message: "Element not found",
                })
              ),
          })
        )
      )
    )

    it.effect("handles connection error", () =>
      Effect.gen(function* () {
        const bs = yield* BrowserService
        const result = yield* bs.getUrl().pipe(Effect.either)

        expect(result._tag).toBe("Left")
        if (result._tag === "Left") {
          expect(result.left._tag).toBe("ConnectionError")
        }
      }).pipe(
        Effect.provide(
          BrowserServiceTest({
            getUrl: () =>
              Effect.fail(new ConnectionError({ message: "Chrome not running" })),
          })
        )
      )
    )
  })
})
