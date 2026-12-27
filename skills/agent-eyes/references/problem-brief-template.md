# Problem Brief Template

Use this concise structure in **Stage 03** (after inspecting the captured
screenshot + runtime diagnostics) and update the Verification section in
**Stage 04**. Keep it short, factual, and grounded strictly in observed
evidence.

```markdown
## Problem Brief

- **Target:** `<URL or App Window>` (`Mode 1: Web Auto-Inspect` / `Mode 2: Desktop Capture`)
- **What I Saw:**
  - Visual: <1–2 crisp bullets describing what is visibly wrong in the captured PNG>
  - Runtime / Console / Network: <exact error message, HTTP status, overflow px, or "None">
- **Root Cause:**
  - `<path/to/file>:<line>` — <clear 1-sentence explanation of why it happens>
- **Fix Applied (or Proposed):**
  - <short bullet list of exact edits>
- **Visual & Runtime Verification (Before → After):**
  - Console errors: `N → 0`
  - Failed requests: `N → 0`
  - Broken images / Overflow: `N → 0`
  - Screenshot check: <confirmed visually in `after/*.png`>
```
