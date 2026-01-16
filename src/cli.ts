#!/usr/bin/env bun

/**
 * Browser CLI - Headless browser automation via CDP
 *
 * Usage:
 *   browser open https://example.com    # Navigate (auto-starts Chrome)
 *   browser snapshot                     # Get accessibility tree
 *   browser click "button[Submit]"       # Click element
 *   browser fill "#email" "test@test.com" # Fill input
 *   browser screenshot                   # Take screenshot
 *   browser close                        # Close Chrome
 */

import { Args, Command, Options } from "@effect/cli"
import { BunContext, BunRuntime } from "@effect/platform-bun"
import { Console, Effect, Option, Layer } from "effect"
import {
  BrowserService,
  BrowserServiceLive,
  type BrowserError,
  type SnapshotResult,
} from "./services/BrowserService.js"

// =============================================================================
// Global Options
// =============================================================================

const jsonOption = Options.boolean("json").pipe(
  Options.withAlias("j"),
  Options.withDescription("Output as JSON"),
  Options.withDefault(false)
)

const profileOption = Options.boolean("profile").pipe(
  Options.withAlias("p"),
  Options.withDescription("Use Chrome user profile for cookies/auth"),
  Options.withDefault(false)
)

// =============================================================================
// Helpers
// =============================================================================

const unwrap = <T>(opt: Option.Option<T>): T | undefined => Option.getOrUndefined(opt)

const ensureChrome = (profile: boolean) =>
  Effect.gen(function* () {
    const bs = yield* BrowserService
    yield* bs.startChrome(profile)
  })

const formatError = (e: BrowserError): string => {
  if ("url" in e) return `Navigation error: ${e.message} (${e.url})`
  if ("selector" in e) return `Element error: ${e.message} (${e.selector}, ${e.operation})`
  return e.message
}

// =============================================================================
// Commands
// =============================================================================

// open <url>
const openCommand = Command.make(
  "open",
  {
    url: Args.text({ name: "url" }),
    json: jsonOption,
    profile: profileOption,
    waitUntil: Options.choice("waitUntil", ["load", "domcontentloaded", "networkidle"]).pipe(
      Options.withDescription("Wait until this event before returning"),
      Options.optional
    ),
  },
  ({ url, json, profile, waitUntil }) =>
    Effect.gen(function* () {
      yield* ensureChrome(profile)
      const bs = yield* BrowserService
      const result = yield* bs.navigate(url, unwrap(waitUntil) as "load" | "domcontentloaded" | "networkidle" | undefined)

      if (json) {
        yield* Console.log(JSON.stringify(result, null, 2))
      } else {
        yield* Console.log(`${result.title}\n${result.url}`)
      }
    }).pipe(
      Effect.catchAll((e) => Console.error(formatError(e)))
    )
)

// back
const backCommand = Command.make(
  "back",
  { json: jsonOption },
  ({ json }) =>
    Effect.gen(function* () {
      const bs = yield* BrowserService
      yield* bs.back()
      if (json) {
        yield* Console.log(JSON.stringify({ success: true }))
      } else {
        yield* Console.log("Navigated back")
      }
    }).pipe(
      Effect.catchAll((e) => Console.error(formatError(e)))
    )
)

// forward
const forwardCommand = Command.make(
  "forward",
  { json: jsonOption },
  ({ json }) =>
    Effect.gen(function* () {
      const bs = yield* BrowserService
      yield* bs.forward()
      if (json) {
        yield* Console.log(JSON.stringify({ success: true }))
      } else {
        yield* Console.log("Navigated forward")
      }
    }).pipe(
      Effect.catchAll((e) => Console.error(formatError(e)))
    )
)

// reload
const reloadCommand = Command.make(
  "reload",
  { json: jsonOption },
  ({ json }) =>
    Effect.gen(function* () {
      const bs = yield* BrowserService
      yield* bs.reload()
      if (json) {
        yield* Console.log(JSON.stringify({ success: true }))
      } else {
        yield* Console.log("Page reloaded")
      }
    }).pipe(
      Effect.catchAll((e) => Console.error(formatError(e)))
    )
)

// click <selector>
const clickCommand = Command.make(
  "click",
  {
    selector: Args.text({ name: "selector" }),
    json: jsonOption,
  },
  ({ selector, json }) =>
    Effect.gen(function* () {
      const bs = yield* BrowserService
      yield* bs.click(selector)
      if (json) {
        yield* Console.log(JSON.stringify({ success: true }))
      } else {
        yield* Console.log(`Clicked: ${selector}`)
      }
    }).pipe(
      Effect.catchAll((e) => Console.error(formatError(e)))
    )
)

// fill <selector> <value>
const fillCommand = Command.make(
  "fill",
  {
    selector: Args.text({ name: "selector" }),
    value: Args.text({ name: "value" }),
    json: jsonOption,
  },
  ({ selector, value, json }) =>
    Effect.gen(function* () {
      const bs = yield* BrowserService
      yield* bs.fill(selector, value)
      if (json) {
        yield* Console.log(JSON.stringify({ success: true }))
      } else {
        yield* Console.log(`Filled: ${selector}`)
      }
    }).pipe(
      Effect.catchAll((e) => Console.error(formatError(e)))
    )
)

// type <selector> <text>
const typeCommand = Command.make(
  "type",
  {
    selector: Args.text({ name: "selector" }),
    text: Args.text({ name: "text" }),
    json: jsonOption,
    delay: Options.integer("delay").pipe(
      Options.withDescription("Delay between keystrokes in ms"),
      Options.optional
    ),
    clear: Options.boolean("clear").pipe(
      Options.withDescription("Clear the field first"),
      Options.withDefault(false)
    ),
  },
  ({ selector, text, json, delay, clear }) =>
    Effect.gen(function* () {
      const bs = yield* BrowserService
      yield* bs.type(selector, text, { delay: unwrap(delay), clear })
      if (json) {
        yield* Console.log(JSON.stringify({ success: true }))
      } else {
        yield* Console.log(`Typed in: ${selector}`)
      }
    }).pipe(
      Effect.catchAll((e) => Console.error(formatError(e)))
    )
)

// hover <selector>
const hoverCommand = Command.make(
  "hover",
  {
    selector: Args.text({ name: "selector" }),
    json: jsonOption,
  },
  ({ selector, json }) =>
    Effect.gen(function* () {
      const bs = yield* BrowserService
      yield* bs.hover(selector)
      if (json) {
        yield* Console.log(JSON.stringify({ success: true }))
      } else {
        yield* Console.log(`Hovered: ${selector}`)
      }
    }).pipe(
      Effect.catchAll((e) => Console.error(formatError(e)))
    )
)

// check <selector>
const checkCommand = Command.make(
  "check",
  {
    selector: Args.text({ name: "selector" }),
    json: jsonOption,
  },
  ({ selector, json }) =>
    Effect.gen(function* () {
      const bs = yield* BrowserService
      yield* bs.check(selector)
      if (json) {
        yield* Console.log(JSON.stringify({ success: true }))
      } else {
        yield* Console.log(`Checked: ${selector}`)
      }
    }).pipe(
      Effect.catchAll((e) => Console.error(formatError(e)))
    )
)

// uncheck <selector>
const uncheckCommand = Command.make(
  "uncheck",
  {
    selector: Args.text({ name: "selector" }),
    json: jsonOption,
  },
  ({ selector, json }) =>
    Effect.gen(function* () {
      const bs = yield* BrowserService
      yield* bs.uncheck(selector)
      if (json) {
        yield* Console.log(JSON.stringify({ success: true }))
      } else {
        yield* Console.log(`Unchecked: ${selector}`)
      }
    }).pipe(
      Effect.catchAll((e) => Console.error(formatError(e)))
    )
)

// press <key>
const pressCommand = Command.make(
  "press",
  {
    key: Args.text({ name: "key" }),
    json: jsonOption,
    selector: Options.text("selector").pipe(
      Options.withDescription("Press key on specific element"),
      Options.optional
    ),
  },
  ({ key, json, selector }) =>
    Effect.gen(function* () {
      const bs = yield* BrowserService
      yield* bs.press(key, unwrap(selector))
      if (json) {
        yield* Console.log(JSON.stringify({ success: true }))
      } else {
        yield* Console.log(`Pressed: ${key}`)
      }
    }).pipe(
      Effect.catchAll((e) => Console.error(formatError(e)))
    )
)

// select <selector> <value>
const selectCommand = Command.make(
  "select",
  {
    selector: Args.text({ name: "selector" }),
    value: Args.text({ name: "value" }),
    json: jsonOption,
  },
  ({ selector, value, json }) =>
    Effect.gen(function* () {
      const bs = yield* BrowserService
      yield* bs.select(selector, value)
      if (json) {
        yield* Console.log(JSON.stringify({ success: true }))
      } else {
        yield* Console.log(`Selected: ${value} in ${selector}`)
      }
    }).pipe(
      Effect.catchAll((e) => Console.error(formatError(e)))
    )
)

// snapshot
const snapshotCommand = Command.make(
  "snapshot",
  {
    json: jsonOption,
    interactive: Options.boolean("interactive").pipe(
      Options.withAlias("i"),
      Options.withDescription("Only show interactive elements"),
      Options.withDefault(false)
    ),
    depth: Options.integer("depth").pipe(
      Options.withDescription("Maximum tree depth"),
      Options.optional
    ),
    compact: Options.boolean("compact").pipe(
      Options.withAlias("c"),
      Options.withDescription("Remove empty structural elements"),
      Options.withDefault(false)
    ),
    selector: Options.text("selector").pipe(
      Options.withDescription("CSS selector to scope the snapshot"),
      Options.optional
    ),
  },
  ({ json, interactive, depth, compact, selector }) =>
    Effect.gen(function* () {
      const bs = yield* BrowserService
      const result: SnapshotResult = yield* bs.snapshot({
        interactive,
        maxDepth: unwrap(depth),
        compact,
        selector: unwrap(selector),
      })

      if (json) {
        yield* Console.log(JSON.stringify({ snapshot: result.tree, stats: result.stats }, null, 2))
      } else {
        yield* Console.log(result.tree)
      }
    }).pipe(
      Effect.catchAll((e) => Console.error(formatError(e)))
    )
)

// screenshot
const screenshotCommand = Command.make(
  "screenshot",
  {
    path: Args.text({ name: "path" }).pipe(Args.optional),
    json: jsonOption,
    fullPage: Options.boolean("full-page").pipe(
      Options.withAlias("f"),
      Options.withDescription("Capture full page"),
      Options.withDefault(false)
    ),
    selector: Options.text("selector").pipe(
      Options.withDescription("Capture specific element"),
      Options.optional
    ),
  },
  ({ path, json, fullPage, selector }) =>
    Effect.gen(function* () {
      const bs = yield* BrowserService
      const result = yield* bs.screenshot({
        path: unwrap(path),
        fullPage,
        selector: unwrap(selector),
      })

      if (json) {
        yield* Console.log(JSON.stringify(result, null, 2))
      } else {
        yield* Console.log(`Saved to: ${result.path}`)
      }
    }).pipe(
      Effect.catchAll((e) => Console.error(formatError(e)))
    )
)

// content
const contentCommand = Command.make(
  "content",
  {
    selector: Args.text({ name: "selector" }).pipe(Args.optional),
    json: jsonOption,
  },
  ({ selector, json }) =>
    Effect.gen(function* () {
      const bs = yield* BrowserService
      const html = yield* bs.content(unwrap(selector))

      if (json) {
        yield* Console.log(JSON.stringify({ html }, null, 2))
      } else {
        yield* Console.log(html)
      }
    }).pipe(
      Effect.catchAll((e) => Console.error(formatError(e)))
    )
)

// eval <script>
const evalCommand = Command.make(
  "eval",
  {
    script: Args.text({ name: "script" }),
    json: jsonOption,
  },
  ({ script, json }) =>
    Effect.gen(function* () {
      const bs = yield* BrowserService
      const result = yield* bs.evaluate<unknown>(script)

      if (json) {
        yield* Console.log(JSON.stringify({ result }, null, 2))
      } else {
        yield* Console.log(typeof result === "object" ? JSON.stringify(result, null, 2) : String(result))
      }
    }).pipe(
      Effect.catchAll((e) => Console.error(formatError(e)))
    )
)

// get <property>
const getCommand = Command.make(
  "get",
  {
    property: Args.text({ name: "property" }),
    selector: Args.text({ name: "selector" }).pipe(Args.optional),
    json: jsonOption,
  },
  ({ property, selector, json }) =>
    Effect.gen(function* () {
      const bs = yield* BrowserService
      let value: string

      switch (property) {
        case "url":
          value = yield* bs.getUrl()
          break
        case "title":
          value = yield* bs.getTitle()
          break
        case "text": {
          const sel = unwrap(selector)
          if (!sel) {
            yield* Console.error("Selector required for text")
            return
          }
          value = yield* bs.getText(sel)
          break
        }
        case "html":
          value = yield* bs.content(unwrap(selector))
          break
        default:
          yield* Console.error(`Unknown property: ${property}. Use: url, title, text, html`)
          return
      }

      if (json) {
        yield* Console.log(JSON.stringify({ [property]: value }, null, 2))
      } else {
        yield* Console.log(value)
      }
    }).pipe(
      Effect.catchAll((e) => Console.error(formatError(e)))
    )
)

// wait
const waitCommand = Command.make(
  "wait",
  {
    selector: Args.text({ name: "selector" }),
    json: jsonOption,
    timeout: Options.integer("timeout").pipe(
      Options.withDescription("Timeout in ms"),
      Options.optional
    ),
    state: Options.choice("state", ["attached", "detached", "visible", "hidden"]).pipe(
      Options.withDescription("Wait for element state"),
      Options.optional
    ),
  },
  ({ selector, json, timeout, state }) =>
    Effect.gen(function* () {
      const bs = yield* BrowserService
      yield* bs.wait(selector, {
        timeout: unwrap(timeout),
        state: unwrap(state) as "attached" | "detached" | "visible" | "hidden" | undefined,
      })

      if (json) {
        yield* Console.log(JSON.stringify({ success: true }))
      } else {
        yield* Console.log(`Element found: ${selector}`)
      }
    }).pipe(
      Effect.catchAll((e) => Console.error(formatError(e)))
    )
)

// tab subcommands
const tabListCommand = Command.make(
  "list",
  { json: jsonOption },
  ({ json }) =>
    Effect.gen(function* () {
      const bs = yield* BrowserService
      const tabs = yield* bs.tabList()

      if (json) {
        yield* Console.log(JSON.stringify({ tabs }, null, 2))
      } else {
        for (const tab of tabs) {
          yield* Console.log(`${tab.active ? "* " : "  "}[${tab.index}] ${tab.title || tab.url}`)
        }
      }
    }).pipe(
      Effect.catchAll((e) => Console.error(formatError(e)))
    )
)

const tabNewCommand = Command.make(
  "new",
  { json: jsonOption },
  ({ json }) =>
    Effect.gen(function* () {
      const bs = yield* BrowserService
      const index = yield* bs.tabNew()

      if (json) {
        yield* Console.log(JSON.stringify({ index }))
      } else {
        yield* Console.log(`Opened tab ${index}`)
      }
    }).pipe(
      Effect.catchAll((e) => Console.error(formatError(e)))
    )
)

const tabSwitchCommand = Command.make(
  "switch",
  {
    index: Args.integer({ name: "index" }),
    json: jsonOption,
  },
  ({ index, json }) =>
    Effect.gen(function* () {
      const bs = yield* BrowserService
      yield* bs.tabSwitch(index)

      if (json) {
        yield* Console.log(JSON.stringify({ success: true }))
      } else {
        yield* Console.log(`Switched to tab ${index}`)
      }
    }).pipe(
      Effect.catchAll((e) => Console.error(formatError(e)))
    )
)

const tabCloseCommand = Command.make(
  "close",
  {
    index: Args.integer({ name: "index" }).pipe(Args.optional),
    json: jsonOption,
  },
  ({ index, json }) =>
    Effect.gen(function* () {
      const bs = yield* BrowserService
      yield* bs.tabClose(unwrap(index))

      if (json) {
        yield* Console.log(JSON.stringify({ success: true }))
      } else {
        yield* Console.log("Tab closed")
      }
    }).pipe(
      Effect.catchAll((e) => Console.error(formatError(e)))
    )
)

const tabCommand = Command.make("tab", {}).pipe(
  Command.withSubcommands([tabListCommand, tabNewCommand, tabSwitchCommand, tabCloseCommand])
)

// scroll
const scrollCommand = Command.make(
  "scroll",
  {
    direction: Args.choice(
      [
        ["up", "up"],
        ["down", "down"],
        ["left", "left"],
        ["right", "right"],
      ] as const,
      { name: "direction" }
    ).pipe(Args.optional),
    json: jsonOption,
    amount: Options.integer("amount").pipe(
      Options.withDescription("Scroll amount in pixels"),
      Options.optional
    ),
    selector: Options.text("selector").pipe(
      Options.withDescription("Element to scroll"),
      Options.optional
    ),
    x: Options.integer("x").pipe(Options.withDescription("Horizontal scroll"), Options.optional),
    y: Options.integer("y").pipe(Options.withDescription("Vertical scroll"), Options.optional),
  },
  ({ direction, json, amount, selector, x, y }) =>
    Effect.gen(function* () {
      const bs = yield* BrowserService
      yield* bs.scroll({
        direction: unwrap(direction),
        amount: unwrap(amount),
        selector: unwrap(selector),
        x: unwrap(x),
        y: unwrap(y),
      })

      if (json) {
        yield* Console.log(JSON.stringify({ success: true }))
      } else {
        yield* Console.log("Scrolled")
      }
    }).pipe(
      Effect.catchAll((e) => Console.error(formatError(e)))
    )
)

// pick <message>
const pickCommand = Command.make(
  "pick",
  {
    message: Args.text({ name: "message" }),
    json: jsonOption,
    multi: Options.boolean("multi").pipe(
      Options.withDescription("Allow multiple selections"),
      Options.withDefault(false)
    ),
  },
  ({ message, json, multi }) =>
    Effect.gen(function* () {
      const bs = yield* BrowserService

      const pickerScript = `
(async () => {
  const message = ${JSON.stringify(message)};
  const multi = ${multi};
  const selections = [];
  let overlay = null;
  let highlightEl = null;
  let messageEl = null;
  let selectionsEl = null;

  overlay = document.createElement('div');
  overlay.id = 'browser-pick-overlay';
  overlay.style.cssText = 'position:fixed;top:0;left:0;right:0;bottom:0;z-index:999999;pointer-events:none;';

  messageEl = document.createElement('div');
  messageEl.style.cssText = 'position:fixed;top:20px;left:50%;transform:translateX(-50%);background:#1a1a2e;color:white;padding:12px 24px;border-radius:8px;font-family:system-ui;font-size:14px;z-index:1000000;pointer-events:auto;box-shadow:0 4px 20px rgba(0,0,0,0.3);';
  messageEl.innerHTML = '<div style="margin-bottom:8px;font-weight:600;">' + message + '</div><div style="font-size:12px;color:#888;">Click to select' + (multi ? ' (Cmd+click for multi)' : '') + ' | Enter to confirm | ESC to cancel</div>';

  selectionsEl = document.createElement('div');
  selectionsEl.style.cssText = 'position:fixed;bottom:20px;left:50%;transform:translateX(-50%);background:#1a1a2e;color:white;padding:12px 24px;border-radius:8px;font-family:system-ui;font-size:12px;z-index:1000000;max-height:200px;overflow:auto;display:none;';

  highlightEl = document.createElement('div');
  highlightEl.style.cssText = 'position:absolute;border:2px solid #4f46e5;background:rgba(79,70,229,0.1);pointer-events:none;transition:all 0.1s;';

  overlay.appendChild(highlightEl);
  document.body.appendChild(overlay);
  document.body.appendChild(messageEl);
  document.body.appendChild(selectionsEl);

  function getSelector(el) {
    if (el.id) return '#' + el.id;
    if (el.className) {
      const classes = Array.from(el.classList).filter(c => !c.startsWith('browser-pick')).slice(0, 2);
      if (classes.length) return el.tagName.toLowerCase() + '.' + classes.join('.');
    }
    return el.tagName.toLowerCase();
  }

  function getElementInfo(el) {
    const rect = el.getBoundingClientRect();
    return {
      selector: getSelector(el),
      tag: el.tagName.toLowerCase(),
      text: (el.textContent || '').trim().slice(0, 100),
      html: el.outerHTML.slice(0, 500),
      rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
      attributes: Object.fromEntries(Array.from(el.attributes).map(a => [a.name, a.value]))
    };
  }

  function updateHighlight(el) {
    if (!el) {
      highlightEl.style.display = 'none';
      return;
    }
    const rect = el.getBoundingClientRect();
    highlightEl.style.display = 'block';
    highlightEl.style.left = rect.x + 'px';
    highlightEl.style.top = rect.y + 'px';
    highlightEl.style.width = rect.width + 'px';
    highlightEl.style.height = rect.height + 'px';
  }

  function updateSelectionsList() {
    if (selections.length === 0) {
      selectionsEl.style.display = 'none';
      return;
    }
    selectionsEl.style.display = 'block';
    selectionsEl.innerHTML = '<div style="margin-bottom:8px;font-weight:600;">Selected (' + selections.length + '):</div>' +
      selections.map((s, i) => '<div style="padding:4px 0;">' + (i+1) + '. ' + s.selector + '</div>').join('');
  }

  return new Promise((resolve) => {
    function cleanup() {
      overlay.remove();
      messageEl.remove();
      selectionsEl.remove();
      document.removeEventListener('mousemove', onMouseMove);
      document.removeEventListener('click', onClick, true);
      document.removeEventListener('keydown', onKeyDown);
    }

    function onMouseMove(e) {
      const el = document.elementFromPoint(e.clientX, e.clientY);
      if (el && el !== overlay && el !== messageEl && !messageEl.contains(el) && el !== selectionsEl && !selectionsEl.contains(el)) {
        updateHighlight(el);
      }
    }

    function onClick(e) {
      const el = document.elementFromPoint(e.clientX, e.clientY);
      if (!el || el === overlay || el === messageEl || messageEl.contains(el) || el === selectionsEl || selectionsEl.contains(el)) return;

      e.preventDefault();
      e.stopPropagation();

      const info = getElementInfo(el);

      if (multi && (e.metaKey || e.ctrlKey)) {
        selections.push(info);
        updateSelectionsList();
      } else if (multi) {
        selections.push(info);
        updateSelectionsList();
      } else {
        cleanup();
        resolve({ elements: [info] });
      }
    }

    function onKeyDown(e) {
      if (e.key === 'Escape') {
        cleanup();
        resolve({ cancelled: true });
      } else if (e.key === 'Enter') {
        cleanup();
        resolve({ elements: selections.length > 0 ? selections : [] });
      }
    }

    document.addEventListener('mousemove', onMouseMove);
    document.addEventListener('click', onClick, true);
    document.addEventListener('keydown', onKeyDown);
  });
})();
`

      const result = yield* bs.evaluate<{ elements?: Array<{ selector: string; tag: string; text: string }>; cancelled?: boolean }>(pickerScript)

      if (result.cancelled) {
        yield* Console.log("Selection cancelled")
        return
      }

      if (!result.elements || result.elements.length === 0) {
        yield* Console.log("No elements selected")
        return
      }

      if (json) {
        yield* Console.log(
          JSON.stringify(
            result.elements.length === 1 ? result.elements[0] : result.elements,
            null,
            2
          )
        )
      } else {
        for (const el of result.elements) {
          yield* Console.log(`selector: ${el.selector}`)
          yield* Console.log(`tag: ${el.tag}`)
          if (el.text) yield* Console.log(`text: ${el.text}`)
          yield* Console.log("")
        }
      }
    }).pipe(
      Effect.catchAll((e) => Console.error(formatError(e)))
    )
)

// close
const closeCommand = Command.make(
  "close",
  { json: jsonOption },
  ({ json }) =>
    Effect.gen(function* () {
      const bs = yield* BrowserService
      yield* bs.stopChrome()

      if (json) {
        yield* Console.log(JSON.stringify({ success: true }))
      } else {
        yield* Console.log("Chrome stopped")
      }
    }).pipe(
      Effect.catchAll((e) => Console.error(formatError(e)))
    )
)

// =============================================================================
// Main CLI
// =============================================================================

const mainCommand = Command.make("browser", {}).pipe(
  Command.withSubcommands([
    openCommand,
    backCommand,
    forwardCommand,
    reloadCommand,
    clickCommand,
    fillCommand,
    typeCommand,
    hoverCommand,
    checkCommand,
    uncheckCommand,
    pressCommand,
    selectCommand,
    scrollCommand,
    snapshotCommand,
    screenshotCommand,
    contentCommand,
    evalCommand,
    getCommand,
    waitCommand,
    tabCommand,
    pickCommand,
    closeCommand,
  ])
)

// =============================================================================
// Run CLI
// =============================================================================

const cli = Command.run(mainCommand, {
  name: "browser",
  version: "1.0.0",
})

const MainLayer = Layer.mergeAll(BunContext.layer, BrowserServiceLive)

cli(process.argv).pipe(Effect.provide(MainLayer), BunRuntime.runMain)
