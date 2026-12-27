# Sample Problem Brief (Generated Automatically by `agent-eyes`)

Instead of the user taking screenshots and trying to explain what went wrong,
the user simply asked:

> *"Use agent-eyes — something looks broken on my app."*

Here is what the AI agent discovered and verified automatically:

---

## Problem Brief

- **Target:** `http://localhost:5173` (`Mode 1: Web Auto-Inspect`)
- **What I Saw:**
  - Visual: In `mobile.png` (390×844), the pricing card table overflows 142px past the right edge of the viewport, pushing the checkout button off-screen. In `desktop.png`, the hero illustration displays a broken image icon.
  - Runtime / Console / Network:
    - `404 GET http://localhost:5173/images/hero-banner.png` (`Image`)
    - `Console error: TypeError: Cannot read properties of undefined (reading 'price')`
    - `Horizontal overflow: 142px` on mobile (`<table class="pricing-grid">`)
- **Root Cause:**
  - `src/components/Hero.tsx:18` — image path points to `/images/hero-banner.png`, but the file is named `public/images/hero-banner.webp`.
  - `src/styles/pricing.css:42` — `.pricing-grid` has `min-width: 520px` without an overflow wrapper on small screens.
- **Fix Applied:**
  - Updated `src/components/Hero.tsx` to reference `/images/hero-banner.webp`.
  - Wrapped `.pricing-grid` in a responsive container with `overflow-x: auto` and `max-width: 100%`.
- **Visual & Runtime Verification (Before → After):**
  - Console errors: `1 → 0`
  - Failed requests: `1 → 0`
  - Broken images: `1 → 0`
  - Mobile horizontal overflow: `142px → 0px`
  - Screenshot check: Confirmed visually in `.agent-eyes/after/desktop.png` and `.agent-eyes/after/mobile.png`; cleaned up `.agent-eyes/`.
