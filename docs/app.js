(() => {
  "use strict";

  // 1. Hero Interactive Before / After Optical Lens Demo
  const lensCard = document.getElementById("lens-demo");
  if (lensCard) {
    const lensBtns = Array.from(lensCard.querySelectorAll(".lens-btn[data-lens]"));
    const badge = document.getElementById("lens-badge");
    const imgBox = document.getElementById("lens-img");
    const overflowBox = document.getElementById("lens-overflow");
    const mConsole = document.getElementById("m-console");
    const mNet = document.getElementById("m-net");
    const mImg = document.getElementById("m-img");
    const mOverflow = document.getElementById("m-overflow");
    const rootEl = document.getElementById("lens-root");
    const shotEl = document.getElementById("lens-shot");

    const STATES = {
      before: {
        badgeText: "3 issues detected",
        badgeClass: "status-pill status-err",
        imgHtml: "404 missing<br>hero.png",
        overflowText: "<table.pricing-grid> +142px mobile overflow",
        console: "1 err",
        net: "1 (404)",
        img: "1 broken",
        overflow: "142px",
        rootHtml: "Root cause: <code>Hero.tsx:18</code> &amp; <code>pricing.css:42</code>",
        shot: "saved: before/desktop.png + mobile.png",
      },
      after: {
        badgeText: "0 issues — verified",
        badgeClass: "status-pill status-ok",
        imgHtml: "200 OK<br>hero.webp",
        overflowText: "<table.pricing-grid> 0px overflow (390px viewport)",
        console: "0 err",
        net: "0 fail",
        img: "0 broken",
        overflow: "0px",
        rootHtml: "Verified fix: <code>.agent-eyes/</code> cleaned up",
        shot: "checked: after/desktop.png + mobile.png",
      },
    };

    function setLens(mode) {
      const s = STATES[mode] || STATES.before;
      lensCard.dataset.state = mode;
      lensBtns.forEach((btn) => {
        btn.setAttribute("aria-pressed", String(btn.dataset.lens === mode));
      });
      if (badge) {
        badge.textContent = s.badgeText;
        badge.className = s.badgeClass;
      }
      if (imgBox) imgBox.innerHTML = s.imgHtml;
      if (overflowBox) overflowBox.textContent = s.overflowText;
      if (mConsole) mConsole.textContent = s.console;
      if (mNet) mNet.textContent = s.net;
      if (mImg) mImg.textContent = s.img;
      if (mOverflow) mOverflow.textContent = s.overflow;
      if (rootEl) rootEl.innerHTML = s.rootHtml;
      if (shotEl) shotEl.textContent = s.shot;
    }

    lensBtns.forEach((btn) => {
      btn.addEventListener("click", () => setLens(btn.dataset.lens));
    });
  }

  // 2. Interactive 4-Stage Pipeline Switcher (with optional tour pause)
  const STAGES = [
    {
      kicker: "Stage 01 — Locate",
      head: "Auto-discover ports, git changes, and logs.",
      body: "Runs collect_context.py in under a second so the agent knows which localhost port is live and what files changed recently — no copy-pasting URLs or stack info.",
      code: `$ python3 scripts/collect_context.py --cwd .

{
  "listening_ports": [{ "port": 5173, "process": "node", "likely_dev_server": true }],
  "git": { "branch": "main", "modified_files": [" M src/components/Hero.tsx"] },
  "display_available": true
}`,
      metric: "Output: ports + git diff + redacted logs",
    },
    {
      kicker: "Stage 02 — Capture",
      head: "See the live page or active window directly.",
      body: "Uses Chrome DevTools MCP or inspect_web.mjs for web apps (desktop + mobile PNGs, console, network, overflow) or capture_desktop.py for native app windows and redacted clipboard errors.",
      code: `$ node scripts/inspect_web.mjs "http://localhost:5173" --out-dir .agent-eyes/before --mobile

{
  "status": "ok",
  "counts": { "pageErrors": 0, "consoleErrors": 1, "networkFailures": 1, "brokenImages": 1, "mobileOverflowPx": 142 }
}`,
      metric: "Output: PNG screenshots + report.md + report.json",
    },
    {
      kicker: "Stage 03 — Diagnose",
      head: "Tie pixels and errors straight to source code.",
      body: "Inspects the captured PNGs with vision alongside exact error lines and writes a concise Problem Brief pointing to the exact file, line, and CSS or JS root cause.",
      code: `## Problem Brief
- Target: http://localhost:5173 (Mode 1: Web Auto-Inspect)
- Visual: Broken hero image + pricing table clips 142px right on mobile
- Root Cause:
  - src/components/Hero.tsx:18 (hero-banner.png -> hero-banner.webp)
  - src/styles/pricing.css:42 (min-width: 520px without overflow-x: auto)`,
      metric: "Output: Evidence-grounded Problem Brief",
    },
    {
      kicker: "Stage 04 — Verify & Clean Up",
      head: "Re-capture to prove the bug is gone.",
      body: "After applying the fix, runs a second capture into .agent-eyes/after to confirm console errors, failed requests, and overflow all drop to zero — then removes temporary captures.",
      code: `$ node scripts/inspect_web.mjs "http://localhost:5173" --out-dir .agent-eyes/after --mobile

Before -> After:
  consoleErrors: 1 -> 0   |  networkFailures: 1 -> 0
  brokenImages:  1 -> 0   |  mobileOverflow:  142px -> 0px
$ rm -rf .agent-eyes`,
      metric: "Output: Verified fix + clean git working tree",
    },
  ];

  const stageBtns = Array.from(document.querySelectorAll(".stage-item[data-stage]"));
  const stKicker = document.getElementById("st-kicker");
  const stHead = document.getElementById("st-head");
  const stBody = document.getElementById("st-body");
  const stCode = document.getElementById("st-code");
  const stMetric = document.getElementById("st-metric");
  const stTourBtn = document.getElementById("st-tour-btn");

  if (stageBtns.length && stKicker) {
    let activeIdx = 0;
    let paused = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let timer = null;

    function showStage(idx) {
      activeIdx = idx;
      const item = STAGES[idx];
      stageBtns.forEach((btn, i) => {
        btn.setAttribute("aria-selected", String(i === idx));
      });
      stKicker.textContent = item.kicker;
      stHead.textContent = item.head;
      stBody.textContent = item.body;
      stCode.textContent = item.code;
      stMetric.textContent = item.metric;
    }

    function syncTourButton() {
      if (!stTourBtn) return;
      stTourBtn.setAttribute("aria-pressed", String(paused));
      stTourBtn.textContent = paused ? "Resume tour" : "Pause tour";
    }

    function startTour() {
      if (timer) clearInterval(timer);
      if (paused) return;
      timer = setInterval(() => showStage((activeIdx + 1) % STAGES.length), 5500);
    }

    stageBtns.forEach((btn, i) => {
      btn.addEventListener("click", () => {
        paused = true;
        syncTourButton();
        if (timer) clearInterval(timer);
        showStage(i);
      });
    });

    if (stTourBtn) {
      stTourBtn.addEventListener("click", () => {
        paused = !paused;
        syncTourButton();
        if (paused && timer) clearInterval(timer);
        else startTour();
      });
    }

    syncTourButton();
    startTour();
  }

  // 3. Accessible Tab Groups (Modes + Agent Installers)
  function initTabs(selector) {
    const tablist = document.querySelector(selector);
    if (!tablist) return;
    const tabs = Array.from(tablist.querySelectorAll('[role="tab"]'));

    function activate(tab, focusTab) {
      tabs.forEach((t) => {
        const selected = t === tab;
        t.setAttribute("aria-selected", String(selected));
        t.tabIndex = selected ? 0 : -1;
        const panelId = t.getAttribute("aria-controls");
        const panel = panelId ? document.getElementById(panelId) : null;
        if (panel) panel.hidden = !selected;
      });
      if (focusTab) tab.focus();
    }

    tabs.forEach((tab, idx) => {
      tab.tabIndex = tab.getAttribute("aria-selected") === "true" ? 0 : -1;
      tab.addEventListener("click", () => activate(tab, false));
      tab.addEventListener("keydown", (e) => {
        if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
          e.preventDefault();
          const next =
            e.key === "ArrowRight"
              ? (idx + 1) % tabs.length
              : (idx - 1 + tabs.length) % tabs.length;
          activate(tabs[next], true);
        }
      });
    });
  }

  initTabs(".segmented");
  initTabs(".agent-tabs");

  // 4. Copy-to-Clipboard buttons
  async function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      return;
    }
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    document.execCommand("copy");
    document.body.removeChild(ta);
  }

  document.querySelectorAll(".copy-btn[data-copy-target]").forEach((btn) => {
    let resetTimer = null;
    btn.addEventListener("click", async () => {
      const target = document.getElementById(btn.dataset.copyTarget);
      if (!target) return;
      try {
        await copyText(target.textContent.trim());
        btn.textContent = "Copied";
        btn.classList.add("copied");
        if (resetTimer) clearTimeout(resetTimer);
        resetTimer = setTimeout(() => {
          btn.textContent = "Copy";
          btn.classList.remove("copied");
        }, 1800);
      } catch {
        btn.textContent = "Failed";
      }
    });
  });

  // 5. Step Completion Tracker (localStorage)
  const STORAGE_KEY = "agent-eyes.completed-steps.v1";
  const stepCards = Array.from(document.querySelectorAll(".step-card[data-step]"));
  const progressCount = document.getElementById("progress-count");
  const progressFill = document.getElementById("progress-fill");
  const validIds = new Set(stepCards.map((card) => card.dataset.step));

  function loadDoneSteps() {
    try {
      const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]");
      if (!Array.isArray(parsed)) return new Set();
      return new Set(parsed.map(String).filter((id) => validIds.has(id)));
    } catch {
      return new Set();
    }
  }

  function saveDoneSteps(set) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(Array.from(set)));
    } catch {}
  }

  const doneSteps = loadDoneSteps();

  function syncStepUI() {
    stepCards.forEach((card) => {
      const done = doneSteps.has(card.dataset.step);
      card.classList.toggle("is-done", done);
      const btn = card.querySelector(".done-btn");
      if (btn) {
        btn.setAttribute("aria-pressed", String(done));
        btn.textContent = done ? "Done" : "Mark done";
      }
    });
    const total = stepCards.length;
    const count = doneSteps.size;
    if (progressCount) progressCount.textContent = `${count} / ${total}`;
    if (progressFill && total > 0) {
      progressFill.style.width = `${Math.round((count / total) * 100)}%`;
    }
  }

  stepCards.forEach((card) => {
    const btn = card.querySelector(".done-btn");
    if (!btn) return;
    btn.addEventListener("click", () => {
      const id = card.dataset.step;
      if (doneSteps.has(id)) doneSteps.delete(id);
      else doneSteps.add(id);
      saveDoneSteps(doneSteps);
      syncStepUI();
    });
  });
  syncStepUI();

  // 6. Sticky Guide Navigation Highlight
  const guideLinks = Array.from(document.querySelectorAll("#guide-nav a"));
  const guideSections = guideLinks
    .map((a) => document.querySelector(a.getAttribute("href")))
    .filter(Boolean);

  if (guideSections.length && "IntersectionObserver" in window) {
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          const id = `#${entry.target.id}`;
          guideLinks.forEach((a) => {
            a.classList.toggle("active", a.getAttribute("href") === id);
          });
        });
      },
      { rootMargin: "-25% 0px -60% 0px" }
    );
    guideSections.forEach((sec) => observer.observe(sec));
  }

  // 7. Diagram Lightbox Dialog
  const dialog = document.getElementById("lightbox");
  const dialogBody = document.getElementById("lightbox-body");
  const dialogCaption = document.getElementById("lightbox-caption");
  const dialogClose = document.getElementById("lightbox-close");

  if (dialog && dialogBody && dialogCaption) {
    document.querySelectorAll("[data-lightbox-src]").forEach((trigger) => {
      trigger.addEventListener("click", () => {
        const src = trigger.getAttribute("data-lightbox-src");
        const caption = trigger.getAttribute("data-lightbox-caption") || "Diagram preview";
        const thumb = trigger.querySelector("img");
        const img = document.createElement("img");
        img.src = src;
        img.alt = thumb ? thumb.alt : caption;
        dialogBody.replaceChildren(img);
        dialogCaption.textContent = caption;
        if (typeof dialog.showModal === "function") {
          dialog.showModal();
        }
      });
    });

    if (dialogClose) {
      dialogClose.addEventListener("click", () => dialog.close());
    }
    dialog.addEventListener("click", (e) => {
      if (e.target === dialog) dialog.close();
    });
    dialog.addEventListener("close", () => {
      dialogBody.replaceChildren();
    });
  }
})();
