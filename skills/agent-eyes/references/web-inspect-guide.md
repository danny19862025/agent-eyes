# Mode 1 — Web & App Auto-Inspect Guide

Use this reference when diagnosing a web app, website, localhost dev server, or
browser UI without asking the user for screenshots.

## Tool Priority Order

Pick the highest-capability tool available in your current agent runtime:

1. **Chrome DevTools MCP / Built-in Browser Subagent (interactive bugs)**
   - Best when reproducing multi-step flows (clicking buttons, opening modals,
     submitting forms, checking hover/focus states, inspecting live network
     payloads, or testing authenticated sessions already open in a browser).
   - Workflow:
     1. Navigate to the URL (or reuse the open tab).
     2. Reproduce the user's action if needed.
     3. Capture screenshot (`take_screenshot`), console messages
        (`list_console_messages`), failed network requests
        (`list_network_requests`), and DOM/a11y snapshot (`take_snapshot`).
2. **Bundled `scripts/inspect_web.mjs` (zero-dependency automated audit)**
   - Best for CLI agents (Claude Code, OpenAI Codex, local terminals) or fast
     one-shot visual + DOM + console + network bundles.
   - Uses local Chrome / Chromium / Edge over CDP with Node.js >= 22's built-in
     `WebSocket` — no `npm install` needed.

## Common `inspect_web.mjs` Recipes

```sh
# Standard desktop + mobile check
node scripts/inspect_web.mjs "http://localhost:5173" \
  --out-dir .agent-eyes/before \
  --mobile

# Full-page capture for long landing pages or dashboards
node scripts/inspect_web.mjs "http://localhost:3000/dashboard" \
  --out-dir .agent-eyes/before \
  --full-page

# Pinpoint one broken component (captures element.png + computed styles + rect)
node scripts/inspect_web.mjs "http://localhost:3000" \
  --selector ".pricing-card" \
  --out-dir .agent-eyes/before

# Slow client-side hydration / data fetch
node scripts/inspect_web.mjs "http://localhost:3000" \
  --wait-ms 3000 \
  --out-dir .agent-eyes/before

# Bug behind a form or menu: steps run in the order given
node scripts/inspect_web.mjs "http://localhost:3000/login" \
  --type "#email => test@example.com" \
  --click "button[type=submit]" \
  --wait-for ".dashboard" \
  --out-dir .agent-eyes/before

# CI gate: exit 3 on errors or overflow
node scripts/inspect_web.mjs "http://localhost:3000" --mobile --fail-on errors,overflow

# What changed between two runs
node scripts/compare_runs.mjs .agent-eyes/before .agent-eyes/after --fail-on-new
```

Steps wait up to 10 seconds for their element. A click fails with a clear message
if another element covers the target, which is often the bug itself. Typed text is
left out of the step log, but it is visible in the shell command and can appear in
screenshots, so use test accounts only.

## What to Check in the Output

Open `desktop.png` (and `mobile.png` / `element.png`) with your vision tool,
then read `report.md`:

| Signal | What It Usually Means |
|---|---|
| `frameworkOverlays` non-empty | Vite, Next.js, Webpack, or React threw a compile/runtime error overlay — the exact file & line is right inside the overlay text. |
| `pageErrors` > 0 | Uncaught JavaScript exception crashed rendering (often leads to a blank white screen). |
| `consoleErrors` > 0 | React hydration mismatch, missing env var, invalid prop, CORS failure, or runtime error. |
| `networkFailures` > 0 | Broken API endpoint (404/500), missing static asset, wrong base path, or CORS block. |
| `brokenImages` > 0 | Wrong relative image path, missing build asset, or 404 remote image. |
| `horizontalOverflowPx` > 0 | Fixed-width child, unbreakable long text/code block, or negative margin pushing past the viewport (especially on `--mobile`). |
| `accessibilityIssues` > 0 | Missing alt text, form labels, or button names, or text contrast below WCAG AA. Text over images or gradients is not checked. |
| `dialogs` non-empty | The page opened `alert`, `confirm`, or `prompt`. Alerts are accepted; questions are declined. |
| Visual mismatch in PNG | Z-index overlap, clipped text, low contrast, broken flex/grid alignment, or wrong spacing — trace back with `--selector`. |

## Custom Browser Binary

If Chrome/Chromium is installed in a non-standard path, set:

```sh
AGENT_EYES_BROWSER="/path/to/chromium" node scripts/inspect_web.mjs "http://localhost:3000"
```
