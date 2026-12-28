# Agent-Eyes

**Stop taking screenshots just to explain a bug to your AI agent — give the agent eyes to see the problem itself.**

**[Open the interactive guide website →](https://danny19862025.github.io/agent-eyes/)**

Instead of manually taking screenshots, cropping them, uploading them, and writing long explanations of what looks broken on your screen or web app, **`agent-eyes`** lets your AI agent inspect the problem directly, diagnose the root cause in your code, fix it, and visually verify the fix before replying.

Works with **Google Antigravity**, **Claude Code**, **OpenAI Codex**, **Cursor**, **Windsurf**, and any other AI coding agent that supports `SKILL.md` skills.

![Agent-Eyes Architecture Overview](assets/overview-architecture.jpg)

---

## How It Works (Two Automatic Modes)

| Mode | When It Runs | What the AI Sees Automatically |
|---|---|---|
| **Mode 1 — Web & App Auto-Inspect** | Your bug is in a web app, website, or `localhost:<port>` dev server | Opens the page itself, captures **desktop & mobile screenshots**, and collects **console errors**, **uncaught JS exceptions**, **failed network requests (4xx/5xx)**, **broken images**, **horizontal layout overflow**, and **Vite/Next/React error overlays**. |
| **Mode 2 — Desktop, Window & Clipboard Auto-Capture** | Your bug is in a native desktop app, IDE, terminal, or window open on your computer | Automatically grabs your **active window** (or a specific window by name, or full screen), optionally reads **redacted clipboard error text**, and views the screenshot directly with its own vision — across **Linux (Wayland & X11)**, **macOS**, and **Windows / WSL**. |

### Mode 1: Web & App Auto-Inspect

![Mode 1 Web and App Auto-Inspect Workflow](assets/mode-1-web-inspect.jpg)

### Mode 2: Desktop & Window Auto-Capture

![Mode 2 Desktop and Window Capture Workflow](assets/mode-2-desktop-capture.jpg)

Both modes run a disciplined **4-stage loop**:

1. **`01 Locate`** — Automatically finds running local dev servers/ports, recent `git status`/`git diff`, project scripts, and logs (`scripts/collect_context.py`).
2. **`02 Capture`** — Uses Chrome DevTools MCP / built-in browser / zero-dependency `scripts/inspect_web.mjs` (Mode 1) or cross-platform `scripts/capture_desktop.py` (Mode 2) to see the problem firsthand.
3. **`03 Diagnose`** — Produces a crisp **Problem Brief** tying exact visual & runtime evidence directly to the offending file and line in your codebase.
4. **`04 Verify & Clean Up`** — Re-captures after fixing to confirm visually and programmatically that the bug is gone, then removes temporary `.agent-eyes/` files.

> **See a sample output:** [`examples/sample-problem-brief.md`](examples/sample-problem-brief.md)

---

## Quick Install (1 Command for Any AI Agent)

Clone this repository:

```bash
git clone https://github.com/danny19862025/agent-eyes.git
cd agent-eyes
```

### Linux / macOS / WSL

```bash
chmod +x install.sh
./install.sh antigravity   # Google Antigravity (global)
./install.sh claude        # Claude Code (global)
./install.sh codex         # OpenAI Codex (global)
./install.sh workspace ~/code/my-app   # One project (.agents/skills/)
./install.sh cursor ~/code/my-app      # One project (.cursor/rules/ + .agents/skills/)
./install.sh all           # Install globally for Antigravity + Claude Code + Codex
```

### Windows (PowerShell)

```powershell
.\install.ps1 antigravity
.\install.ps1 claude
.\install.ps1 codex
.\install.ps1 workspace C:\code\my-app
.\install.ps1 cursor C:\code\my-app
.\install.ps1 all
```

---

## How to Use

After installing, just ask your agent in plain English. It runs the scripts for you.

**1. Open your project in a new agent session.** Agents load skills when a session starts. For example, with Claude Code:

```bash
cd ~/code/my-app
claude
```

**2. Ask it to look at the problem.** Paste one of these into the chat, and change the address to match your app.

Website or web app:

```text
Use agent-eyes to check http://localhost:3000 on desktop and mobile, and fix what is broken.
```

Desktop app or window:

```text
Use agent-eyes to capture my Firefox window and tell me what is wrong.
```

**3. Optional: run the scripts yourself.** Run these from the cloned `agent-eyes` folder. On Windows, use `python` if `python3` is not found.

Check a web page. Saves screenshots and `report.md`:

```bash
node skills/agent-eyes/scripts/inspect_web.mjs http://localhost:3000 --mobile --out-dir .agent-eyes/web
```

Capture the active window after 3 seconds. Saves `capture.png`:

```bash
python3 skills/agent-eyes/scripts/capture_desktop.py --mode active --delay 3 --out-dir .agent-eyes/desktop
```

---

## Manual Setup by AI Agent

| AI Agent | Global Path | Project Path |
|---|---|---|
| **Google Antigravity** | `~/.gemini/config/skills/agent-eyes/` | `.agents/skills/agent-eyes/` |
| **Claude Code** | `~/.claude/skills/agent-eyes/` | `.claude/skills/agent-eyes/` |
| **OpenAI Codex** | `~/.codex/skills/agent-eyes/` | `.agents/skills/agent-eyes/` |
| **Cursor / Windsurf** | — | `.cursor/rules/agent-eyes.mdc` + `.agents/skills/agent-eyes/` |

Copy the `skills/agent-eyes` folder into the matching path and start a fresh chat session.

---

## Copy-Paste Prompt Cheat Sheet

Once installed, you never have to take a screenshot first. Just say:

- **Web app / localhost:**
  > *"Use `agent-eyes` to look at my running app and see what is broken."*
  > *"Check `http://localhost:3000` on desktop and mobile with `agent-eyes` and fix any layout or console errors."*
  > *"Inspect `.pricing-card` on my dev server using `agent-eyes` — it looks misaligned."*
- **Desktop / active window (local agents):**
  > *"Look at my active window with `agent-eyes` and tell me what's wrong."*
  > *"Capture my Firefox window in 3 seconds with `agent-eyes` — I'll hover over the broken menu."*
  > *"Grab my active window and clipboard error with `agent-eyes` and fix it."*

---

## Zero-Dependency Bundled Scripts

All bundled scripts use only **Python 3 standard library** and **Node.js ≥ 22 built-in WebSocket** (no `pip install` or `npm install` needed):

| Script | Purpose | Requirements |
|---|---|---|
| `skills/agent-eyes/scripts/inspect_web.mjs` | Opens any URL in headless Chrome/Chromium/Edge via CDP; saves `desktop.png`, `mobile.png`, `element.png`, `report.json`, and `report.md` (console errors, uncaught exceptions, failed network requests, broken images, overflow, framework error overlays, basic accessibility). Can click, type, and wait first, and exit non-zero for CI. | Node.js ≥ 22 + local Chrome / Chromium / Edge |
| `skills/agent-eyes/scripts/compare_runs.mjs` | Compares two capture folders: fixed, new, and remaining issues, plus screenshot diffs. | Node.js ≥ 22.2 |
| `skills/agent-eyes/scripts/capture_desktop.py` | Captures active window, named window, screen region, full screen, window list, and redacted clipboard text. | Python 3 + native OS tool (`grim`/`maim`/`scrot` on Linux, built-in `screencapture` on macOS, built-in PowerShell on Windows/WSL) |
| `skills/agent-eyes/scripts/collect_context.py` | Auto-discovers listening local dev ports, git status/diff/commits, project stack, and redacted log tails. | Python 3 |

Reach a bug behind a form, then compare before and after your fix:

```bash
node skills/agent-eyes/scripts/inspect_web.mjs localhost:3000/login --mobile \
  --type "#email => test@example.com" --click "button[type=submit]" --wait-for ".dashboard" \
  --out-dir .agent-eyes/before

node skills/agent-eyes/scripts/compare_runs.mjs .agent-eyes/before .agent-eyes/after
```

Use it as a CI check. It exits with code 3 when a listed check finds issues:

```bash
node skills/agent-eyes/scripts/inspect_web.mjs localhost:3000 --mobile --fail-on errors,overflow
```

Check your machine's desktop capture readiness anytime:

```bash
python3 skills/agent-eyes/scripts/capture_desktop.py --doctor
```

---

## Privacy & Safety Built In

- **Active window first:** Mode 2 defaults to capturing only the currently focused window (or a named window) instead of your entire screen. If that window cannot be captured, it reports an error; it never captures the whole screen unless you ask for `--mode full`.
- **Automatic secret redaction:** Clipboard text and tailed logs automatically scrub common API keys (`sk-`, `ghp_`, `AIza`, `AKIA`), Bearer tokens, private keys, passwords and secrets in `.env`, JSON, and `key=value` form, and credentials inside URLs.
- **No leftover screenshots in git:** Temporary captures go into `.agent-eyes/` and are deleted after verification.
- **No security bypasses:** Never bypasses OS Screen Recording permissions, login walls, 2FA, or CAPTCHAs.

---

## What Is Inside This Repo

```text
agent-eyes/
├── LICENSE
├── README.md
├── install.sh
├── install.ps1
├── assets/
│   ├── overview-architecture.jpg
│   ├── mode-1-web-inspect.jpg
│   └── mode-2-desktop-capture.jpg
├── docs/
│   ├── index.html
│   ├── styles.css
│   ├── motion.css
│   ├── app.js
│   ├── motion.js
│   └── assets/
├── examples/
│   └── sample-problem-brief.md
├── tests/
└── skills/
    └── agent-eyes/
        ├── SKILL.md
        ├── references/
        │   ├── web-inspect-guide.md
        │   ├── desktop-capture-guide.md
        │   └── problem-brief-template.md
        └── scripts/
            ├── capture_desktop.py
            ├── inspect_web.mjs
            ├── compare_runs.mjs
            ├── collect_context.py
            ├── redaction.py
            └── lib/
```

---

## Development

The tests use only Python 3.10+, Node.js, and a local Chrome. Desktop capture is tested with stub tools, so your screen is never read.

```bash
python3 -m unittest discover tests
node --test tests/*.test.mjs
```

---

## License

MIT — see [`LICENSE`](LICENSE).
