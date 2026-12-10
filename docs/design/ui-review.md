# UI review: Claude Desktop looks at a Beadweaver screen

*(Built: the review window, bw-uhav; the Gates fixtures, bw-gvea; the MCP server, its install
command and these docs, bw-hfum. Epic bw-hnew.)*

A user who wants a second pair of eyes on a screen asks Claude Desktop to review it. Claude
Desktop starts a local MCP server, which starts one isolated VS Code, puts a screen into a named
state in a chosen theme, and hands Claude the pixels and the text. Claude can then click, hover and
type, read the console, and judge the screen against the spec page and the product's words.

## Install and use

1. In this checkout: `npm run compile` and `npm run compile:tests` (the window runs the extension
   built here, from this checkout).
2. `npm run ui-review:install`. It merges `mcpServers["beadweaver-ui-review"]` (`node` plus the
   absolute path of `scripts/ui-review/mcp-server.js`) into
   `%APPDATA%\Claude\claude_desktop_config.json`, after writing a timestamped backup beside it. It
   keeps every other server, reads the file back, and is idempotent. A config that is not JSON is
   refused untouched.
3. Restart Claude Desktop (it reads the config at start).
4. Ask, for example: "Review the Gates page in the three-layers fixture in all three themes."

`npm run ui-review:install -- --uninstall` removes only that entry (with a backup). Moving the
checkout means running install again: it rewrites a stale path.

**Setup failures name their fix (bw-bknu).** Before it starts a window the server checks the build
output (`dist/extension.js`, `out/test/demo/cdp.js`, `out/test/demo/index.js`) and the VS Code cache
folder (`scripts/ui-review/preflight.js`). A missing build is an error that asks for `npm run
compile` and/or `npm run compile:tests` by name; the server does not build it itself. A failed VS
Code download says whether the network, the cache folder or the unpacking failed, with the library's
own error appended. `list_screens` and the first `show` say which checkout the server serves from, and
call it out when that is a bead worktree under `.beads/worktrees`; `npm run ui-review:install` prints a
warning when run from one (Claude Desktop would keep serving that branch's build).

**Which build is running (bw-vddq).** The window loads the extension once, at launch, and stays warm,
so a rebuild after that is not picked up. The server stamps the build output (newest mtime of
`dist/extension.js` and `out/test/demo/*`, plus the checkout's commit) when it starts the window, and
every `show` states that stamp and the checkout. When `dist/` or `out/` on disk is newer than the
stamp, `show` adds a WARNING naming the newer files and saying to restart the server (toggle
`beadweaver-ui-review` in Claude Desktop, or restart it). It does not reload the window itself: a
reload hangs every later call (bw-bskj).

## The tools

| tool | does |
|---|---|
| `list_screens`, `list_fixtures` | the registry below, and each fixture's story (what the reviewer should see and why); no window needed |
| `show(screen, fixture, theme)` | applies the fixture, sets the theme (`dark`, `light`, `hc`), opens the screen; returns the screen as an image (cropped, 2x), a smaller image of the whole window, the text snapshot (a `# focus` line naming the focused element by role and name, the accessibility tree with that node marked `[focused]`, and visible text), the story and the spec page path |
| `act(action, ...)` | `click`, `hover`, `type`, `select`, `key`, `command` or `scroll`; elements by CSS `selector` or visible `text` in the screen's target; returns the new image and snapshot. `select` needs `text` (the option's visible text) and a `selector` or `target_text` (the drop-down's label); it sets the value and fires `input` and `change`. `key` takes `Tab`, `Shift+Tab`, `ArrowDown`, `Enter`, `Escape`, `Space`, … or one character, and is sent as trusted input; `command` refuses the window-reload commands (`reloadWindow`, `reloadWindowWithExtensionsDisabled`, `restartExtensionHost`) and says to use `reset`, because a reload restarts the extension host that holds the review pipe and `window.js` does not reconnect (bw-bskj) |
| `full_page: true` (on `show`, `act`, `reset`) | Below the fold (bw-ygby): the plain image is the top of the page only, since a screenshot shows what is painted. `full_page` returns ordered tiles covering the webview's whole scroll height (`scripts/ui-review/tiles.js` plans them; the last is pulled back to end at the bottom), and says the range covered. `act scroll` brings one element to the top instead |
| `console()` | console messages and errors since the last call |
| `reset()` | re-applies the current fixture and reopens the screen |

An unknown screen, fixture or theme is a JSON-RPC error (-32602) that names the valid values. The
tool descriptions tell Claude what a good review looks at, and point to the `vscode-ux-design`
guidance and [conventions.md](conventions.md) (state words; "the user", "agent" and "Beadweaver").

The window starts on the first tool call that needs it (about a minute; later calls take seconds),
stays warm, and is closed with its workspace, home and profile when the server's stdin closes,
which is what happens when Claude Desktop quits. Tool calls run one at a time.

## The screen registry

`SCREENS` in `scripts/ui-review/mcp-server.js`:

| screen | command | view type | target | spec | default fixture |
|---|---|---|---|---|---|
| `gates` | `beadweaver.showGates` | `beadweaver.gates` | webview | [gates.md](gates.md) | `defaults` |
| `bead-runs` | `beadweaver.openBead` | `beadweaver.bead` | webview | [checks.md](checks.md) | `bead-runs` |
| `merge-form` | `beadweaver.mergeReviewBead` | `beadweaver.decision` | webview | [checks.md](checks.md) | `merge-form-failed-recheck` |

Fixtures for Gates (`scripts/ui-review/fixtures/gates.js`): `defaults`, `three-layers`,
`merge-locked`, `area-rule`, `invalid-settings`, `long-names`.

Fixtures for `bead-runs` (`scripts/ui-review/fixtures/beadRuns.js`, bw-vezu): `bead-runs`. A fixture that names its
`screen` is shown on that screen only; it also carries `openArgs` (the bead id the command opens) and an `apply` that
seeds the isolated workspace with run records, logs and the bead's own metadata, since this screen's state is the run
directory and the bead, not a settings layer. `fixtures/index.js` joins the sets for the server.

Fixtures for `merge-form` (`scripts/ui-review/fixtures/mergeForm.js`, bw-xyyk): `merge-form-failed-recheck`, a Build and tests that
failed then passed and a later Re-check that failed (the Checks section's verdict line, cards, stale mark and collapsed command).
The label that makes the bead Ready to merge is the dispatcher's, and the demo workspace's dispatcher removes it within seconds, so
show this screen through `scripts/ui-review/merge-form.review.js <out-dir>` (theme first, then fixture, open and capture at once);
through the MCP `show` the page can read "is not awaiting a decision".

## Adding a screen

1. Make the screen openable by one command id (a `beadweaver.*` command that shows it).
2. If `scripts/ui-review/window.js` has no shorthand for it, `open('<command id>')` already takes a
   raw command id, so add the entry with `open` set to that id; add a `SCREENS` shorthand in
   `window.js` only if the screen needs to wait for a webview (`open` waits for one for `gates`).
3. Add an entry to `SCREENS` in `mcp-server.js`: `open`, `command`, `viewType`, `target`
   (`webview` or `workbench`: where `act` finds elements), `captureSelector` (a CSS selector to
   crop to, or none), `spec` (its page under `docs/design/`), `defaultFixture`, `about`.
4. Give it fixtures: today the server has one fixture set (`fixtures/gates.js`), shared by all
   screens, applied to the window's isolated workspace and home. A fixture is data (`globalSettings`,
   `projectSettings`, `teamSettings`, `story`, `expect`); add entries there, or generalise
   `createServer`'s `fixtures` dependency to be per screen when a second screen needs state that
   is not settings.
5. Add the screen to `mcp-server.test.js` (the registry test asserts the key list) and extend
   `mcp-smoke.js` if its first call should change.
6. Add a row to the registry table above.

## Adding a fixture

An entry in `FIXTURES` in `scripts/ui-review/fixtures/gates.js` with a `story` and an `expect`
(`scripts/ui-review/fixtures/gates.test.js` checks that the real policy the fixture produces
matches `expect`). The server clears every layer before applying a fixture, so a fixture states
only what it sets.

## Verifying it

- `node --test scripts/ui-review/mcp-server.test.js`: the protocol against a fake window.
- `node --test scripts/ui-review/install.test.js`: the installer, against a temp `APPDATA`.
- `node --test scripts/ui-review/window.test.js`: the isolation rules and `keyEvents`, the key-name to
  CDP-event mapping.
- `npm run ui-review:act-input-smoke` (bw-nuym): a real window on the `area-rule` fixture, in dark and hc;
  Tab moves focus, ArrowDown changes the focused scope picker, `select` of `kit-hooks` lists the AI
  review rule under Merge and `docs` does not.
- `npm run ui-review:mcp-smoke`: the real server and a real window, driven by a scripted stdio MCP
  client; checks a valid PNG, text naming the gates, and that after stdin closes no VS Code process
  or `<tmp>/bw-demo-*` folder remains.
- `npm run ui-review:act-smoke`: a real window, three times over: `show` the Gates page, `act` click
  "Edit this gate…", and check the returned snapshot holds the editor heading and its accessibility
  tree (bw-pdqq).

## How `act` settles (bw-pdqq)

A click in a webview often only posts a message; the panel then replaces the iframe document
asynchronously, so a fixed pause captured the screen from before the step. `act` now tags the
current document (`window.tag()`), runs the step, and `window.settle(tag)` waits for a different
document (or, for a step that navigates nothing, 1.2 s without one), then 250 ms with no DOM change,
capped at 10 s. The result says `settled after N ms` (and `a new document loaded`), or warns that
the webview had not settled when the cap ran out. `capture` reads the accessibility tree's frame id
afresh and retries (re-finding the webview) when the frame went away mid-read.

## Why

- **`key` is CDP input, `select` is a script.** Events a page script makes (`new KeyboardEvent`,
  `element.click()`) are untrusted: the browser runs no default action for them, so Tab never moved
  focus and ArrowDown never changed a drop-down (bw-nuym; also why bw-dcpz saw no focus ring). `key`
  therefore goes through `Input.dispatchKeyEvent` on the webview target after focusing its inner
  frame. A native `<select>` popup is drawn by the browser and cannot be clicked from a script, so
  `select` sets the value by the option's visible text and fires the `input` and `change` events the
  page listens for (`src/views/gatesHtml.ts`), which is what choosing the option fires. `click` is
  still `element.click()`.

- **Desktop first.** The user already has Claude Desktop open; an MCP server is how it gets
  tools, and its image content blocks put the pixels in front of the model without a file hand-off.
- **A warm window.** VS Code with the extension takes about a minute to start and hundreds of MB
  of RAM. One window kept across calls (and closed on exit) makes each `show` take seconds and
  keeps memory to one instance, instead of a launch per screenshot.
- **CDP and the extension host, not extest or a browser render.** A browser render of the webview
  HTML would not be the product (no theme tokens, no VS Code chrome, no commands). extest drives
  the UI through a slow, brittle selector layer and owns the process for a test run. A named pipe
  into the extension host (commands, theme) plus the Chrome DevTools Protocol (pixels,
  accessibility tree, console) gives the real product, driven from outside, at screenshot speed.
- **Isolation by refusal.** The window refuses (`assertIsolated`) any workspace or home that is not
  a scratch folder under its own temp root, so a review never reads or changes the user's repo,
  settings or bead store.
