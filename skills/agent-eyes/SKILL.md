---
name: agent-eyes
description: >-
  Give the AI agent eyes to inspect and diagnose UI, web app, desktop app, or
  terminal problems automatically — instead of the user manually taking
  screenshots and explaining what is wrong. Supports two modes: (1) Web & App
  Auto-Inspect — opens or connects to a running web page or localhost dev
  server, captures desktop/mobile screenshots, and collects DOM/CSS layout
  issues, broken images, framework error overlays, console errors, uncaught JS
  exceptions, and failed network requests; (2) Desktop & Window Auto-Capture —
  automatically captures the user's active window, a named app window, screen
  region, full screen, redacted clipboard error text, and local runtime/git/log
  context across Linux (Wayland & X11), macOS, and Windows/WSL. Works across
  Antigravity, Claude Code, OpenAI Codex, Cursor, Windsurf, and any SKILL.md
  agent. Use whenever the user says something looks broken, asks the agent to
  look at their screen, window, browser, or app to see the problem, wants to
  skip taking screenshots to show a bug, or wants visual verification of a fix.
---

# Agent-Eyes (Auto-Inspect & Screen-Capture Debugging)

Instead of asking the user to take screenshots, crop them, upload them, and
explain what is broken, **look at the problem directly** through a disciplined
4-stage loop:
**`01 Locate` → `02 Capture` → `03 Diagnose` → `04 Verify & Clean Up`**.

`scripts/` and `references/` paths below are relative to this skill's folder.
Run the commands from the user's project, using the full path to the script, so
that `.agent-eyes/` is created in the project.

## Choose the Right Capture Mode

Pick the mode that matches the user's problem (or run **Both** when a web app
is also showing terminal/desktop issues):

1. **Mode 1 — Web & App Auto-Inspect** (local dev server, staging site, web UI)
   - Best when the problem lives in a browser tab, `localhost:<port>`, or web
     URL.
   - Captures visual screenshots **plus** console errors, uncaught exceptions,
     failed HTTP/network requests, broken images, horizontal overflow, and
     Vite/Next/React error overlays.
2. **Mode 2 — Desktop, Window & Clipboard Auto-Capture** (native app, IDE, OS
   UI, terminal, or live browser window on the user's screen)
   - Best when the problem is inside a desktop GUI app, a window already open
     on the user's computer, or an error copied to the clipboard.
   - Captures the **active window** or a **named window** (preferred over full
     screen for privacy and focus) and lets you view the PNG directly with your
     own vision.

---

## Stage 01 — Locate Target & Gather Context

Never ask the user "what port is it running on?" or "what files did you change?"
before checking yourself.

1. **Run the context collector** in the project directory:
   ```sh
   python3 scripts/collect_context.py --cwd .
   ```
   Add `--log <path>` (repeatable) if an app or server log file exists.
   This automatically discovers:
   - Running local dev servers & listening ports (`http://localhost:<port>`)
   - Recent `git status`, `git diff --stat`, and last 5 commits
   - Project stack (`package.json` scripts, Python/Rust/Go markers)
   - Whether a local desktop display server is available (`display_available`)
2. **Pick the target:**
   - If the user gave a URL or a local dev port was discovered → run **Mode 1**.
   - If the user asked you to look at their screen / desktop / app window (and
     `display_available: true`) → run **Mode 2**.
   - If no dev server is running yet for a local web project, start it (or check
     if it fails to start — the startup traceback often *is* the problem!).

---

## Stage 02 — Capture Evidence Directly

### Mode 1 — Web & App Auto-Inspect

Use the richest tool available in your environment:

1. **If Chrome DevTools MCP or a built-in browser tool is available:**
   - Navigate to the target URL, take a screenshot, inspect console messages,
     network failures, and DOM snapshot/styles (see
     [references/web-inspect-guide.md](./references/web-inspect-guide.md)).
2. **Otherwise (or for a fast one-command diagnostic bundle):**
   Run the bundled zero-dependency Chromium CDP inspector:
   ```sh
   node scripts/inspect_web.mjs "http://localhost:3000" \
     --out-dir .agent-eyes/before \
     --mobile
   ```
   Optional flags:
   - `--full-page` — capture entire scrollable page height
   - `--selector ".broken-card"` — capture element screenshot + bounding box +
     computed CSS styles
   - `--wait-ms 2000` — wait longer for client-rendered data
   - `--click "<css>"`, `--type "<css> => <text>"`, `--wait-for "<css>"` — reach
     a bug behind a menu, modal, or form; steps run in the order given
   - `--fail-on errors,overflow` — exit code 3 if those checks find issues
   - `--no-sandbox` — use in restricted Linux containers if Chrome requires it
3. **Inspect the captured files yourself:**
   - View `desktop.png` (and `mobile.png` / `element.png`) with your own vision
     (`view_file` or image reader).
   - Read `report.md` (or `report.json`) for exact console errors, uncaught
     exceptions, failed 4xx/5xx requests, broken images, layout overflow, and
     accessibility issues (missing alt text, labels, or names; low contrast).
   - Check `status` and `warnings` first: `step_failed` or `blocked_challenge`
     means the page you wanted was not reached.

### Mode 2 — Desktop, Window & Clipboard Auto-Capture

Full platform details are in
[references/desktop-capture-guide.md](./references/desktop-capture-guide.md).

1. **Check environment (first run on a machine):**
   ```sh
   python3 scripts/capture_desktop.py --doctor
   ```
2. **Prefer active or named window capture (better focus & privacy):**
   ```sh
   # Capture the currently focused window (+ redacted clipboard error text if useful)
   python3 scripts/capture_desktop.py --mode active --clipboard --out-dir .agent-eyes/before
   ```
   Or find and target a specific open app window by title:
   ```sh
   python3 scripts/capture_desktop.py --list-windows
   python3 scripts/capture_desktop.py --mode window --window "Firefox" --out-dir .agent-eyes/before
   ```
   Need the user to hover a menu or focus a window first? Use `--delay 3`.
   Only use `--mode full` when the issue spans multiple windows or OS chrome.
   If a window or region cannot be captured, the script returns an error instead
   of capturing the whole screen. Ask the user before retrying with `--mode full`.
3. **Inspect `capture.png` with your own vision** (and read `clipboard.txt` if
   captured).
4. **Headless / Remote VM Fallback:**
   If `capture_desktop.py` returns `"status": "headless"` (e.g., running inside
   a cloud/SSH VM without access to the user's physical display), say so clearly
   in one sentence and automatically fall back to **Mode 1** (`inspect_web.mjs`
   against the app) and **runtime/log/git inspection** (`collect_context.py`).

---

## Stage 03 — Diagnose & Write a Concise Problem Brief

Before editing code, synthesize what you actually observed using
[references/problem-brief-template.md](./references/problem-brief-template.md):

1. **What I Saw** — exact visual symptoms from your own screenshot inspection +
   exact console/network/log errors (never invent unverified details).
2. **Root Cause** — trace the symptom directly to the offending file, symbol,
   CSS rule, API route, or command in the codebase.
3. **Fix Plan** — minimal, targeted change to resolve the root cause.

If the user only asked you to *see and explain* the problem, stop here and share
the Problem Brief. If they want it fixed (the default when debugging), apply the
fix and proceed immediately to Stage 04.

---

## Stage 04 — Verify Fix Visually & Clean Up

Never claim a UI or runtime bug is fixed without looking again:

1. **Re-capture after applying the fix:**
   - Mode 1: `node scripts/inspect_web.mjs "<url>" --out-dir .agent-eyes/after --mobile`
   - Mode 2: `python3 scripts/capture_desktop.py --mode active --out-dir .agent-eyes/after`
   Use the same options as the first capture, including any steps.
2. **Compare Before vs. After:**
   - Run `node scripts/compare_runs.mjs .agent-eyes/before .agent-eyes/after`.
     It lists fixed, new, and remaining issues and saves `diff-*.png` with changed
     pixels in red. Investigate every new issue and every warning.
   - Visually inspect the new screenshot (`after/*.png`).
   - Confirm console errors, uncaught exceptions, failed network requests,
     broken images, and overflow counts dropped to zero (or explain any
     pre-existing unrelated items).
3. **Clean up temporary captures:**
   - Delete `.agent-eyes/` once finished (or verify `.agent-eyes/` is listed in
     `.gitignore`) so screenshots and diagnostic dumps are never accidentally
     committed to git.

---

## Privacy, Access & Safety Guardrails

- **Minimize capture scope:** Default to `--mode active` or `--mode window`
  rather than `--mode full` so unrelated private apps (messages, banking,
  password managers) are not captured.
- **Secret redaction:** `capture_desktop.py` and `collect_context.py`
  automatically redact common API keys, tokens, private keys, and passwords from
  captured clipboard text and logs, but still avoid printing raw secrets.
- **Respect security boundaries:** Never bypass login walls, 2FA/SSO prompts,
  CAPTCHAs/anti-bot checks, or OS screen-recording permission prompts. If
  `inspect_web.mjs` reports `blocked_challenge` or hits a login wall, or macOS
  denies `screencapture`, report the exact blocker clearly to the user.
