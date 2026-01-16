#!/usr/bin/env bun

/**
 * Browser CLI - Headless browser automation for AI agents
 *
 * Usage:
 *   browser open https://example.com    # Navigate (auto-starts daemon)
 *   browser snapshot                     # Get accessibility tree
 *   browser click "button[Submit]"       # Click element
 *   browser fill "#email" "test@test.com" # Fill input
 *   browser screenshot                   # Take screenshot
 *   browser close                        # Close browser and daemon
 */

import { Args, Command, Options } from '@effect/cli'
import { FileSystem } from '@effect/platform'
import type { PlatformError } from '@effect/platform/Error'
import { BunContext, BunRuntime, BunFileSystem } from '@effect/platform-bun'
import { Console, Effect, Option, Layer } from 'effect'
import * as net from 'node:net'
import type { Command as CommandType, Response } from './schemas/types.js'
import { DaemonManager } from './services/DaemonManager.js'
import {
  SocketConnectionError,
  SocketTimeoutError,
  SocketProtocolError,
  type SocketError,
  type DaemonManagerError,
} from './errors.js'

// =============================================================================
// Global Options
// =============================================================================

const sessionOption = Options.text('session').pipe(
  Options.withAlias('s'),
  Options.withDescription('Session identifier for the browser instance'),
  Options.withDefault('default')
)

const jsonOption = Options.boolean('json').pipe(
  Options.withAlias('j'),
  Options.withDescription('Output as JSON'),
  Options.withDefault(false)
)

const headedOption = Options.boolean('headed').pipe(
  Options.withDescription('Run browser in headed mode (visible window)'),
  Options.withDefault(false)
)

const profileOption = Options.text('profile').pipe(
  Options.withAlias('p'),
  Options.withDescription('Use Chrome user profile for cookies/auth (true for default profile, or path)'),
  Options.optional
)

// =============================================================================
// Helper: Send command to daemon
// =============================================================================

let commandCounter = 0
function nextCommandId(): string {
  return `cmd-${++commandCounter}-${Date.now()}`
}

const SOCKET_TIMEOUT_MS = 30_000

interface LaunchOptions {
  headless?: boolean
  profile?: boolean | string
}

const sendCommandToSocket = (
  socketPath: string,
  command: CommandType
): Effect.Effect<Response, SocketError> =>
  Effect.async((resume) => {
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
          return
        } catch (e) {
          socket.end()
          resume(
            Effect.fail(
              new SocketProtocolError({ reason: `Invalid JSON response: ${line}`, cause: e })
            )
          )
          return
        }
      }
    })

    socket.on('error', (err) => {
      const nodeErr = err as NodeJS.ErrnoException
      const reason =
        nodeErr.code === 'ECONNREFUSED'
          ? 'Connection refused - daemon not running'
          : nodeErr.code === 'ENOENT'
            ? 'Socket not found - daemon not running'
            : err.message
      resume(Effect.fail(new SocketConnectionError({ socketPath, reason, cause: err })))
    })

    socket.on('timeout', () => {
      socket.destroy()
      resume(Effect.fail(new SocketTimeoutError({ socketPath, timeoutMs: SOCKET_TIMEOUT_MS })))
    })

    socket.setTimeout(SOCKET_TIMEOUT_MS)

    return Effect.sync(() => socket.destroy())
  })

type CliError = SocketError | DaemonManagerError | PlatformError

const ensureDaemonAndLaunch = (
  session: string,
  options: LaunchOptions = {}
): Effect.Effect<string, CliError, DaemonManager | FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const dm = yield* DaemonManager
    const socketPath = yield* dm.ensureRunning(session)

    yield* sendCommandToSocket(socketPath, {
      id: nextCommandId(),
      action: 'launch',
      headless: options.headless ?? true,
      profile: options.profile,
    } as CommandType)

    return socketPath
  })

const sendToDaemon = (
  session: string,
  action: string,
  params: Record<string, unknown> = {},
  launchOptions: LaunchOptions = {}
): Effect.Effect<Response, CliError, DaemonManager | FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const socketPath = yield* ensureDaemonAndLaunch(session, launchOptions)
    const command: CommandType = {
      id: nextCommandId(),
      action,
      ...params,
    } as CommandType
    return yield* sendCommandToSocket(socketPath, command)
  })

// Helper to unwrap Option values
const unwrap = <T>(opt: Option.Option<T>): T | undefined => Option.getOrUndefined(opt)

// Helper to format output
function formatOutput(response: Response, json: boolean): string {
  if (json) {
    return JSON.stringify(response.success ? response.data : { error: response.error }, null, 2)
  }

  if (!response.success) {
    return `Error: ${response.error}`
  }

  const data = response.data as Record<string, unknown>

  // Handle specific response types
  if ('snapshot' in data) {
    return data.snapshot as string
  }
  if ('url' in data && 'title' in data) {
    return `${data.title}\n${data.url}`
  }
  if ('url' in data) {
    return data.url as string
  }
  if ('title' in data) {
    return data.title as string
  }
  if ('html' in data) {
    return data.html as string
  }
  if ('text' in data) {
    return data.text as string
  }
  if ('base64' in data) {
    return `Screenshot saved (${(data.base64 as string).length} bytes base64)`
  }
  if ('path' in data) {
    return `Saved to: ${data.path}`
  }
  if ('tabs' in data) {
    const tabs = data.tabs as Array<{
      index: number
      url: string
      title: string
      active: boolean
    }>
    return tabs
      .map((t) => `${t.active ? '* ' : '  '}[${t.index}] ${t.title || t.url}`)
      .join('\n')
  }

  // Generic output
  return JSON.stringify(data, null, 2)
}

// =============================================================================
// Commands
// =============================================================================

// __daemon (hidden)
const daemonCommandImpl = Command.make(
  '__daemon',
  { session: sessionOption },
  ({ session }) =>
    Effect.gen(function* () {
      // Import dynamically to avoid circular deps
      const { startDaemon } = yield* Effect.promise(() => import('./daemon/server.js'))
      yield* startDaemon(session)
    })
)

// open <url>
const openCommand = Command.make(
  'open',
  {
    url: Args.text({ name: 'url' }),
    session: sessionOption,
    json: jsonOption,
    headed: headedOption,
    profile: profileOption,
    waitUntil: Options.choice('waitUntil', ['load', 'domcontentloaded', 'networkidle']).pipe(
      Options.withDescription('Wait until this event before returning'),
      Options.optional
    ),
  },
  ({ url, session, json, headed, profile, waitUntil }) =>
    Effect.gen(function* () {
      // Parse profile option: "true" means use default, any other string is a path
      const profileValue = unwrap(profile)
      const profileOpt = profileValue === 'true' ? true : profileValue

      const response = yield* sendToDaemon(
        session,
        'navigate',
        { url, waitUntil: Option.getOrElse(waitUntil, () => 'load' as const) },
        { headless: !headed, profile: profileOpt }
      )
      yield* Console.log(formatOutput(response, json))
    })
)

// back
const backCommand = Command.make(
  'back',
  { session: sessionOption, json: jsonOption },
  ({ session, json }) =>
    Effect.gen(function* () {
      const response = yield* sendToDaemon(session, 'back')
      yield* Console.log(formatOutput(response, json))
    })
)

// forward
const forwardCommand = Command.make(
  'forward',
  { session: sessionOption, json: jsonOption },
  ({ session, json }) =>
    Effect.gen(function* () {
      const response = yield* sendToDaemon(session, 'forward')
      yield* Console.log(formatOutput(response, json))
    })
)

// reload
const reloadCommand = Command.make(
  'reload',
  { session: sessionOption, json: jsonOption },
  ({ session, json }) =>
    Effect.gen(function* () {
      const response = yield* sendToDaemon(session, 'reload')
      yield* Console.log(formatOutput(response, json))
    })
)

// click <selector>
const clickCommand = Command.make(
  'click',
  {
    selector: Args.text({ name: 'selector' }),
    session: sessionOption,
    json: jsonOption,
    button: Options.choice('button', ['left', 'right', 'middle']).pipe(
      Options.withDescription('Mouse button'),
      Options.optional
    ),
    count: Options.integer('count').pipe(
      Options.withDescription('Click count'),
      Options.optional
    ),
  },
  ({ selector, session, json, button, count }) =>
    Effect.gen(function* () {
      const response = yield* sendToDaemon(session, 'click', {
        selector,
        button: unwrap(button),
        clickCount: unwrap(count),
      })
      yield* Console.log(formatOutput(response, json))
    })
)

// fill <selector> <value>
const fillCommand = Command.make(
  'fill',
  {
    selector: Args.text({ name: 'selector' }),
    value: Args.text({ name: 'value' }),
    session: sessionOption,
    json: jsonOption,
  },
  ({ selector, value, session, json }) =>
    Effect.gen(function* () {
      const response = yield* sendToDaemon(session, 'fill', { selector, value })
      yield* Console.log(formatOutput(response, json))
    })
)

// type <selector> <text>
const typeCommand = Command.make(
  'type',
  {
    selector: Args.text({ name: 'selector' }),
    text: Args.text({ name: 'text' }),
    session: sessionOption,
    json: jsonOption,
    delay: Options.integer('delay').pipe(
      Options.withDescription('Delay between keystrokes in ms'),
      Options.optional
    ),
    clear: Options.boolean('clear').pipe(
      Options.withDescription('Clear the field first'),
      Options.withDefault(false)
    ),
  },
  ({ selector, text, session, json, delay, clear }) =>
    Effect.gen(function* () {
      const response = yield* sendToDaemon(session, 'type', {
        selector,
        text,
        delay: unwrap(delay),
        clear,
      })
      yield* Console.log(formatOutput(response, json))
    })
)

// hover <selector>
const hoverCommand = Command.make(
  'hover',
  {
    selector: Args.text({ name: 'selector' }),
    session: sessionOption,
    json: jsonOption,
  },
  ({ selector, session, json }) =>
    Effect.gen(function* () {
      const response = yield* sendToDaemon(session, 'hover', { selector })
      yield* Console.log(formatOutput(response, json))
    })
)

// check <selector>
const checkCommand = Command.make(
  'check',
  {
    selector: Args.text({ name: 'selector' }),
    session: sessionOption,
    json: jsonOption,
  },
  ({ selector, session, json }) =>
    Effect.gen(function* () {
      const response = yield* sendToDaemon(session, 'check', { selector })
      yield* Console.log(formatOutput(response, json))
    })
)

// uncheck <selector>
const uncheckCommand = Command.make(
  'uncheck',
  {
    selector: Args.text({ name: 'selector' }),
    session: sessionOption,
    json: jsonOption,
  },
  ({ selector, session, json }) =>
    Effect.gen(function* () {
      const response = yield* sendToDaemon(session, 'uncheck', { selector })
      yield* Console.log(formatOutput(response, json))
    })
)

// press <key>
const pressCommand = Command.make(
  'press',
  {
    key: Args.text({ name: 'key' }),
    session: sessionOption,
    json: jsonOption,
    selector: Options.text('selector').pipe(
      Options.withDescription('Press key on specific element'),
      Options.optional
    ),
  },
  ({ key, session, json, selector }) =>
    Effect.gen(function* () {
      const response = yield* sendToDaemon(session, 'press', { key, selector: unwrap(selector) })
      yield* Console.log(formatOutput(response, json))
    })
)

// select <selector> <value>
const selectCommand = Command.make(
  'select',
  {
    selector: Args.text({ name: 'selector' }),
    value: Args.text({ name: 'value' }),
    session: sessionOption,
    json: jsonOption,
  },
  ({ selector, value, session, json }) =>
    Effect.gen(function* () {
      const response = yield* sendToDaemon(session, 'select', { selector, values: value })
      yield* Console.log(formatOutput(response, json))
    })
)

// snapshot
const snapshotCommand = Command.make(
  'snapshot',
  {
    session: sessionOption,
    json: jsonOption,
    interactive: Options.boolean('interactive').pipe(
      Options.withAlias('i'),
      Options.withDescription('Only show interactive elements'),
      Options.withDefault(false)
    ),
    depth: Options.integer('depth').pipe(
      Options.withDescription('Maximum tree depth'),
      Options.optional
    ),
    compact: Options.boolean('compact').pipe(
      Options.withAlias('c'),
      Options.withDescription('Remove empty structural elements'),
      Options.withDefault(false)
    ),
    selector: Options.text('selector').pipe(
      Options.withDescription('CSS selector to scope the snapshot'),
      Options.optional
    ),
  },
  ({ session, json, interactive, depth, compact, selector }) =>
    Effect.gen(function* () {
      const response = yield* sendToDaemon(session, 'snapshot', {
        interactive,
        maxDepth: Option.getOrUndefined(depth),
        compact,
        selector: Option.getOrUndefined(selector),
      })
      yield* Console.log(formatOutput(response, json))
    })
)

// screenshot
const screenshotCommand = Command.make(
  'screenshot',
  {
    path: Args.text({ name: 'path' }).pipe(Args.optional),
    session: sessionOption,
    json: jsonOption,
    fullPage: Options.boolean('full-page').pipe(
      Options.withAlias('f'),
      Options.withDescription('Capture full page'),
      Options.withDefault(false)
    ),
    selector: Options.text('selector').pipe(
      Options.withDescription('Capture specific element'),
      Options.optional
    ),
    format: Options.choice('format', ['png', 'jpeg']).pipe(
      Options.withDescription('Image format'),
      Options.optional
    ),
    quality: Options.integer('quality').pipe(
      Options.withDescription('JPEG quality (0-100)'),
      Options.optional
    ),
  },
  ({ path, session, json, fullPage, selector, format, quality }) =>
    Effect.gen(function* () {
      const response = yield* sendToDaemon(session, 'screenshot', {
        path: unwrap(path),
        fullPage,
        selector: unwrap(selector),
        format: unwrap(format),
        quality: unwrap(quality),
      })
      yield* Console.log(formatOutput(response, json))
    })
)

// content
const contentCommand = Command.make(
  'content',
  {
    selector: Args.text({ name: 'selector' }).pipe(Args.optional),
    session: sessionOption,
    json: jsonOption,
  },
  ({ selector, session, json }) =>
    Effect.gen(function* () {
      const response = yield* sendToDaemon(session, 'content', { selector: unwrap(selector) })
      yield* Console.log(formatOutput(response, json))
    })
)

// eval <script>
const evalCommand = Command.make(
  'eval',
  {
    script: Args.text({ name: 'script' }),
    session: sessionOption,
    json: jsonOption,
  },
  ({ script, session, json }) =>
    Effect.gen(function* () {
      const response = yield* sendToDaemon(session, 'evaluate', { script })
      yield* Console.log(formatOutput(response, json))
    })
)

// get <property>
const getCommand = Command.make(
  'get',
  {
    property: Args.text({ name: 'property' }),
    selector: Args.text({ name: 'selector' }).pipe(Args.optional),
    session: sessionOption,
    json: jsonOption,
  },
  ({ property, selector, session, json }) =>
    Effect.gen(function* () {
      let response: Response

      switch (property) {
        case 'url':
          response = yield* sendToDaemon(session, 'url')
          break
        case 'title':
          response = yield* sendToDaemon(session, 'title')
          break
        case 'text': {
          const sel = unwrap(selector)
          if (!sel) {
            yield* Console.error('Selector required for text')
            return
          }
          response = yield* sendToDaemon(session, 'gettext', { selector: sel })
          break
        }
        case 'html':
          response = yield* sendToDaemon(session, 'content', { selector: unwrap(selector) })
          break
        default:
          yield* Console.error(`Unknown property: ${property}. Use: url, title, text, html`)
          return
      }

      yield* Console.log(formatOutput(response, json))
    })
)

// wait
const waitCommand = Command.make(
  'wait',
  {
    selector: Args.text({ name: 'selector' }).pipe(Args.optional),
    session: sessionOption,
    json: jsonOption,
    timeout: Options.integer('timeout').pipe(
      Options.withDescription('Timeout in ms'),
      Options.optional
    ),
    state: Options.choice('state', ['attached', 'detached', 'visible', 'hidden']).pipe(
      Options.withDescription('Wait for element state'),
      Options.optional
    ),
  },
  ({ selector, session, json, timeout, state }) =>
    Effect.gen(function* () {
      const response = yield* sendToDaemon(session, 'wait', {
        selector: unwrap(selector),
        timeout: unwrap(timeout),
        state: unwrap(state),
      })
      yield* Console.log(formatOutput(response, json))
    })
)

// tab subcommands
const tabListCommand = Command.make(
  'list',
  { session: sessionOption, json: jsonOption },
  ({ session, json }) =>
    Effect.gen(function* () {
      const response = yield* sendToDaemon(session, 'tab_list')
      yield* Console.log(formatOutput(response, json))
    })
)

const tabNewCommand = Command.make(
  'new',
  { session: sessionOption, json: jsonOption },
  ({ session, json }) =>
    Effect.gen(function* () {
      const response = yield* sendToDaemon(session, 'tab_new')
      yield* Console.log(formatOutput(response, json))
    })
)

const tabSwitchCommand = Command.make(
  'switch',
  {
    index: Args.integer({ name: 'index' }),
    session: sessionOption,
    json: jsonOption,
  },
  ({ index, session, json }) =>
    Effect.gen(function* () {
      const response = yield* sendToDaemon(session, 'tab_switch', { index })
      yield* Console.log(formatOutput(response, json))
    })
)

const tabCloseCommand = Command.make(
  'close',
  {
    index: Args.integer({ name: 'index' }).pipe(Args.optional),
    session: sessionOption,
    json: jsonOption,
  },
  ({ index, session, json }) =>
    Effect.gen(function* () {
      const response = yield* sendToDaemon(session, 'tab_close', { index: unwrap(index) })
      yield* Console.log(formatOutput(response, json))
    })
)

const tabCommand = Command.make('tab', {}).pipe(
  Command.withSubcommands([tabListCommand, tabNewCommand, tabSwitchCommand, tabCloseCommand])
)

// console
const consoleCommand = Command.make(
  'console',
  {
    session: sessionOption,
    json: jsonOption,
    clear: Options.boolean('clear').pipe(
      Options.withDescription('Clear console messages'),
      Options.withDefault(false)
    ),
  },
  ({ session, json, clear }) =>
    Effect.gen(function* () {
      const response = yield* sendToDaemon(session, 'console', { clear })
      yield* Console.log(formatOutput(response, json))
    })
)

// errors
const errorsCommand = Command.make(
  'errors',
  {
    session: sessionOption,
    json: jsonOption,
    clear: Options.boolean('clear').pipe(
      Options.withDescription('Clear errors'),
      Options.withDefault(false)
    ),
  },
  ({ session, json, clear }) =>
    Effect.gen(function* () {
      const response = yield* sendToDaemon(session, 'errors', { clear })
      yield* Console.log(formatOutput(response, json))
    })
)

// close
const closeCommand = Command.make(
  'close',
  { session: sessionOption, json: jsonOption },
  ({ session, json }) =>
    Effect.gen(function* () {
      const response = yield* sendToDaemon(session, 'close')
      yield* Console.log(formatOutput(response, json))
    })
)

// scroll
const scrollCommand = Command.make(
  'scroll',
  {
    direction: Args.choice([['up', 'up'], ['down', 'down'], ['left', 'left'], ['right', 'right']] as const, { name: 'direction' }).pipe(Args.optional),
    session: sessionOption,
    json: jsonOption,
    amount: Options.integer('amount').pipe(
      Options.withDescription('Scroll amount in pixels'),
      Options.optional
    ),
    selector: Options.text('selector').pipe(
      Options.withDescription('Element to scroll'),
      Options.optional
    ),
    x: Options.integer('x').pipe(Options.withDescription('Horizontal scroll'), Options.optional),
    y: Options.integer('y').pipe(Options.withDescription('Vertical scroll'), Options.optional),
  },
  ({ direction, session, json, amount, selector, x, y }) =>
    Effect.gen(function* () {
      const response = yield* sendToDaemon(session, 'scroll', {
        direction: unwrap(direction),
        amount: unwrap(amount),
        selector: unwrap(selector),
        x: unwrap(x),
        y: unwrap(y),
      })
      yield* Console.log(formatOutput(response, json))
    })
)

// pick <message>
const pickCommand = Command.make(
  'pick',
  {
    message: Args.text({ name: 'message' }),
    session: sessionOption,
    json: jsonOption,
    multi: Options.boolean('multi').pipe(
      Options.withDescription('Allow multiple selections'),
      Options.withDefault(false)
    ),
  },
  ({ message, session, json, multi }) =>
    Effect.gen(function* () {
      // Ensure browser is running in headed mode for picking
      const socketPath = yield* ensureDaemonAndLaunch(session, { headless: false })

      // Inject picker script
      const pickerScript = `
(async () => {
  const message = ${JSON.stringify(message)};
  const multi = ${multi};
  const selections = [];
  let overlay = null;
  let highlightEl = null;
  let messageEl = null;
  let selectionsEl = null;

  // Create overlay
  overlay = document.createElement('div');
  overlay.id = 'browser-pick-overlay';
  overlay.style.cssText = 'position:fixed;top:0;left:0;right:0;bottom:0;z-index:999999;pointer-events:none;';

  // Message box
  messageEl = document.createElement('div');
  messageEl.style.cssText = 'position:fixed;top:20px;left:50%;transform:translateX(-50%);background:#1a1a2e;color:white;padding:12px 24px;border-radius:8px;font-family:system-ui;font-size:14px;z-index:1000000;pointer-events:auto;box-shadow:0 4px 20px rgba(0,0,0,0.3);';
  messageEl.innerHTML = '<div style="margin-bottom:8px;font-weight:600;">' + message + '</div><div style="font-size:12px;color:#888;">Click to select' + (multi ? ' (Cmd+click for multi)' : '') + ' | Enter to confirm | ESC to cancel</div>';

  // Selections list
  selectionsEl = document.createElement('div');
  selectionsEl.style.cssText = 'position:fixed;bottom:20px;left:50%;transform:translateX(-50%);background:#1a1a2e;color:white;padding:12px 24px;border-radius:8px;font-family:system-ui;font-size:12px;z-index:1000000;max-height:200px;overflow:auto;display:none;';

  // Highlight element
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

      // Execute picker and wait for result
      const command: CommandType = {
        id: nextCommandId(),
        action: 'evaluate',
        script: pickerScript,
      } as CommandType

      const response = yield* sendCommandToSocket(socketPath, command)

      if (!response.success) {
        yield* Console.error(`Error: ${response.error}`)
        return
      }

      const result = (response.data as { result: { elements?: Array<unknown>; cancelled?: boolean } })
        .result

      if (result.cancelled) {
        yield* Console.log('Selection cancelled')
        return
      }

      if (!result.elements || result.elements.length === 0) {
        yield* Console.log('No elements selected')
        return
      }

      // Output results
      if (json) {
        yield* Console.log(
          JSON.stringify(
            result.elements.length === 1 ? result.elements[0] : result.elements,
            null,
            2
          )
        )
      } else {
        for (const el of result.elements as Array<{ selector: string; tag: string; text: string }>) {
          yield* Console.log(`selector: ${el.selector}`)
          yield* Console.log(`tag: ${el.tag}`)
          if (el.text) yield* Console.log(`text: ${el.text}`)
          yield* Console.log('')
        }
      }
    })
)

// =============================================================================
// Main CLI
// =============================================================================

const mainCommand = Command.make('browser', {}).pipe(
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
    consoleCommand,
    errorsCommand,
    pickCommand,
    closeCommand,
    daemonCommandImpl,
  ])
)

// =============================================================================
// Run CLI
// =============================================================================

const cli = Command.run(mainCommand, {
  name: 'browser',
  version: '1.0.0',
})

const MainLayer = Layer.mergeAll(BunContext.layer, DaemonManager.Live, BunFileSystem.layer)

cli(process.argv).pipe(Effect.provide(MainLayer), BunRuntime.runMain)
