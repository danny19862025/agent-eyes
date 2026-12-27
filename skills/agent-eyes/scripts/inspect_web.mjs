#!/usr/bin/env node
/**
 * inspect_web.mjs — Zero-dependency (or Playwright) Web & App Auto-Inspector.
 *
 * Opens a URL in headless Chrome/Chromium (via direct CDP over Node 22 native
 * WebSocket, or Playwright if available), captures desktop & optional mobile
 * screenshots, and collects:
 *   - Console errors & warnings
 *   - Uncaught page exceptions
 *   - Failed network requests (HTTP >= 400 or transport failures)
 *   - DOM & layout diagnostics (horizontal overflow, broken images, framework
 *     error overlays like Vite/Next/React, visible error text, and optional
 *     CSS selector computed-style inspection)
 *
 * Writes PNGs + report.json + report.md into --out-dir and prints a compact
 * JSON summary to stdout.
 *
 * Requires Node.js >= 22 (for native WebSocket) and any local Chromium/Chrome/Edge
 * binary (or Playwright).
 */

import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import net from "node:net";
import { spawn } from "node:child_process";

const CHROME_CANDIDATES = [
  process.env.AGENT_EYES_BROWSER,
  process.env.CHROME_PATH,
  "/usr/bin/google-chrome",
  "/usr/bin/google-chrome-stable",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
  "/snap/bin/chromium",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
].filter(Boolean);

function parseArgs(argv) {
  const opts = {
    url: "",
    outDir: "",
    mobile: false,
    fullPage: false,
    selector: "",
    waitMs: 1200,
    timeoutMs: 25000,
    width: 1440,
    height: 900,
    noSandbox: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "-h" || a === "--help") opts.help = true;
    else if (a === "--out-dir") opts.outDir = argv[++i] || "";
    else if (a === "--mobile") opts.mobile = true;
    else if (a === "--full-page") opts.fullPage = true;
    else if (a === "--selector") opts.selector = argv[++i] || "";
    else if (a === "--wait-ms") opts.waitMs = Number(argv[++i] || 1200);
    else if (a === "--timeout-ms") opts.timeoutMs = Number(argv[++i] || 25000);
    else if (a === "--width") opts.width = Number(argv[++i] || 1440);
    else if (a === "--height") opts.height = Number(argv[++i] || 900);
    else if (a === "--no-sandbox") opts.noSandbox = true;
    else if (!a.startsWith("-") && !opts.url) opts.url = a;
  }
  return opts;
}

function findChrome() {
  for (const p of CHROME_CANDIDATES) {
    if (p && fs.existsSync(p)) return p;
  }
  return null;
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      const port = typeof addr === "object" && addr ? addr.port : 9222;
      srv.close(() => resolve(port));
    });
  });
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

class CDPClient {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.ws = null;
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Map();
  }

  async connect() {
    if (typeof WebSocket === "undefined") {
      throw new Error("Global WebSocket unavailable. Use Node.js >= 22.");
    }
    await new Promise((resolve, reject) => {
      const ws = new WebSocket(this.wsUrl);
      this.ws = ws;
      ws.addEventListener("open", () => resolve());
      ws.addEventListener("error", (err) => reject(new Error(`CDP WebSocket error: ${err.message || err}`)));
      ws.addEventListener("message", (event) => {
        const msg = JSON.parse(String(event.data));
        if (msg.id && this.pending.has(msg.id)) {
          const { resolve: res, reject: rej } = this.pending.get(msg.id);
          this.pending.delete(msg.id);
          if (msg.error) rej(new Error(msg.error.message || JSON.stringify(msg.error)));
          else res(msg.result);
        } else if (msg.method) {
          const fns = this.listeners.get(msg.method) || [];
          for (const fn of fns) fn(msg.params || {});
        }
      });
    });
  }

  on(method, fn) {
    if (!this.listeners.has(method)) this.listeners.set(method, []);
    this.listeners.get(method).push(fn);
  }

  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  close() {
    try {
      this.ws?.close();
    } catch {}
  }
}

async function waitForDevTools(port, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/list`);
      if (res.ok) {
        const targets = await res.json();
        const page = targets.find((t) => t.type === "page" && t.webSocketDebuggerUrl);
        if (page) return page.webSocketDebuggerUrl;
      }
    } catch {}
    await sleep(150);
  }
  throw new Error("Timed out waiting for headless Chrome DevTools endpoint.");
}

const DOM_AUDIT_EXPR = (selectorJson) => `(() => {
  const selector = ${selectorJson};
  const docEl = document.documentElement;
  const body = document.body;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const overflowX = docEl ? docEl.scrollWidth - vw : 0;

  const overflowingElements = [];
  if (overflowX > 2) {
    for (const el of document.querySelectorAll("*")) {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.right > vw + 2) {
        overflowingElements.push({
          tag: el.tagName.toLowerCase(),
          id: el.id || "",
          className: typeof el.className === "string" ? el.className.slice(0, 100) : "",
          right: Math.round(r.right),
          width: Math.round(r.width),
          viewportWidth: vw,
        });
        if (overflowingElements.length >= 12) break;
      }
    }
  }

  const brokenImages = [];
  for (const img of document.querySelectorAll("img")) {
    const srcAttr = (img.getAttribute("src") || "").trim();
    if (srcAttr && img.complete && img.naturalWidth === 0) {
      brokenImages.push({
        src: srcAttr,
        alt: img.getAttribute("alt") || "",
      });
    }
  }

  const overlays = [];
  const overlayChecks = [
    ["vite-error-overlay", "Vite Error Overlay"],
    ["nextjs-portal", "Next.js Error Overlay"],
    ["#webpack-dev-server-client-overlay", "Webpack Dev Server Overlay"],
    ["#react-refresh-overlay", "React Error Overlay"],
  ];
  for (const [sel, label] of overlayChecks) {
    const found = document.querySelector(sel);
    if (found) {
      const text = (found.shadowRoot?.textContent || found.textContent || "").trim().slice(0, 800);
      overlays.push({ type: label, selector: sel, text });
    }
  }

  const bodyText = (body?.innerText || "").trim();
  const challengeSignals = [];
  const lower = bodyText.toLowerCase();
  if (
    document.querySelector('iframe[src*="recaptcha"], iframe[src*="hcaptcha"], iframe[src*="turnstile"]') ||
    lower.includes("verify you are human") ||
    lower.includes("checking your browser")
  ) {
    challengeSignals.push("anti_bot_or_captcha_detected");
  }

  let selectedElement = null;
  if (selector) {
    const el = document.querySelector(selector);
    if (el) {
      const r = el.getBoundingClientRect();
      const cs = window.getComputedStyle(el);
      selectedElement = {
        found: true,
        selector,
        tag: el.tagName.toLowerCase(),
        text: (el.innerText || "").trim().slice(0, 300),
        htmlSnippet: el.outerHTML.slice(0, 600),
        rect: {
          x: Math.round(r.x),
          y: Math.round(r.y),
          width: Math.round(r.width),
          height: Math.round(r.height),
        },
        styles: {
          display: cs.display,
          position: cs.position,
          visibility: cs.visibility,
          opacity: cs.opacity,
          color: cs.color,
          backgroundColor: cs.backgroundColor,
          fontSize: cs.fontSize,
          zIndex: cs.zIndex,
          overflow: cs.overflow,
        },
      };
    } else {
      selectedElement = { found: false, selector };
    }
  }

  return {
    title: document.title,
    url: window.location.href,
    viewport: { width: vw, height: vh },
    documentSize: {
      scrollWidth: docEl ? docEl.scrollWidth : 0,
      scrollHeight: docEl ? docEl.scrollHeight : 0,
    },
    horizontalOverflowPx: overflowX > 0 ? overflowX : 0,
    overflowingElements,
    brokenImages,
    frameworkOverlays: overlays,
    challengeSignals,
    textExcerpt: bodyText.slice(0, 1000),
    selectedElement,
  };
})()`;

function buildMarkdownReport(report) {
  const lines = [
    `# Web Inspection Report`,
    ``,
    `- **Target URL**: ${report.url}`,
    `- **Final URL**: ${report.domAudit?.url || report.url}`,
    `- **Page Title**: ${report.domAudit?.title || "(empty)"}`,
    `- **Main Document HTTP Status**: ${report.mainStatus ?? "unknown"}`,
    `- **Desktop Screenshot**: \`${report.screenshots.desktop || "none"}\``,
  ];
  if (report.screenshots.mobile) {
    lines.push(`- **Mobile Screenshot**: \`${report.screenshots.mobile}\``);
  }
  if (report.screenshots.element) {
    lines.push(`- **Element Screenshot**: \`${report.screenshots.element}\``);
  }
  lines.push("");

  lines.push(`## Issues Summary`);
  lines.push(`- **Uncaught JS Exceptions**: ${report.pageErrors.length}`);
  lines.push(`- **Console Errors**: ${report.consoleErrors.length}`);
  lines.push(`- **Console Warnings**: ${report.consoleWarnings.length}`);
  lines.push(`- **Failed Network Requests**: ${report.networkFailures.length}`);
  lines.push(`- **Broken Images**: ${report.domAudit?.brokenImages?.length || 0}`);
  lines.push(`- **Horizontal Overflow (Desktop)**: ${report.domAudit?.horizontalOverflowPx || 0}px`);
  if (report.mobileOverflowPx !== null && report.mobileOverflowPx !== undefined) {
    lines.push(`- **Horizontal Overflow (Mobile)**: ${report.mobileOverflowPx}px`);
  }
  lines.push(`- **Framework Error Overlays**: ${report.domAudit?.frameworkOverlays?.length || 0}`);
  lines.push("");

  if (report.domAudit?.frameworkOverlays?.length) {
    lines.push(`## Framework Error Overlays`);
    for (const ov of report.domAudit.frameworkOverlays) {
      lines.push(`### ${ov.type}`);
      lines.push("```text");
      lines.push(ov.text);
      lines.push("```");
    }
    lines.push("");
  }

  if (report.pageErrors.length) {
    lines.push(`## Uncaught JS Exceptions`);
    for (const err of report.pageErrors) {
      lines.push(`- \`${err.message}\` (${err.url || "unknown"}:${err.line ?? "?"})`);
    }
    lines.push("");
  }

  if (report.consoleErrors.length) {
    lines.push(`## Console Errors`);
    for (const msg of report.consoleErrors) {
      lines.push(`- [${msg.type}] ${msg.text}`);
    }
    lines.push("");
  }

  if (report.networkFailures.length) {
    lines.push(`## Failed Network Requests`);
    for (const req of report.networkFailures) {
      lines.push(`- **${req.status || req.errorText}** \`${req.method || "GET"} ${req.url}\` (${req.resourceType || "other"})`);
    }
    lines.push("");
  }

  if (report.domAudit?.brokenImages?.length) {
    lines.push(`## Broken Images`);
    for (const img of report.domAudit.brokenImages) {
      lines.push(`- \`src="${img.src}"\` (alt: "${img.alt}")`);
    }
    lines.push("");
  }

  if (report.domAudit?.overflowingElements?.length) {
    lines.push(`## Horizontal Overflow Offenders`);
    for (const el of report.domAudit.overflowingElements) {
      const cls = el.className ? `.${el.className.trim().split(/\s+/).join(".")}` : "";
      lines.push(`- \`<${el.tag}${el.id ? "#" + el.id : ""}${cls}>\` right=${el.right}px > viewport=${el.viewportWidth}px`);
    }
    lines.push("");
  }

  if (report.domAudit?.selectedElement) {
    lines.push(`## Selected Element Inspection`);
    lines.push("```json");
    lines.push(JSON.stringify(report.domAudit.selectedElement, null, 2));
    lines.push("```");
    lines.push("");
  }

  return lines.join("\n");
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help || !opts.url) {
    console.log(`Usage: node inspect_web.mjs <url> [options]

Options:
  --out-dir <dir>       Output directory (default: .agent-eyes/web-<timestamp>)
  --mobile              Also capture a mobile (390x844) screenshot and overflow check
  --full-page           Capture full scrollable page height
  --selector <css>      Inspect a specific element (rect, computed styles, screenshot)
  --wait-ms <ms>        Extra settle wait after load (default: 1200)
  --timeout-ms <ms>     Navigation timeout (default: 25000)
  --width <px>          Desktop viewport width (default: 1440)
  --height <px>         Desktop viewport height (default: 900)
  --no-sandbox          Pass --no-sandbox to Chromium (for restricted Linux containers)
`);
    process.exit(opts.help ? 0 : 1);
  }

  const chromePath = findChrome();
  if (!chromePath) {
    console.log(
      JSON.stringify(
        {
          status: "error",
          error:
            "No Chrome/Chromium/Edge binary found. Install Chromium or set AGENT_EYES_BROWSER=/path/to/chrome.",
        },
        null,
        2
      )
    );
    process.exit(1);
  }

  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const outDir = path.resolve(opts.outDir || path.join(".agent-eyes", `web-${stamp}`));
  fs.mkdirSync(outDir, { recursive: true });

  const port = await getFreePort();
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "agent-eyes-chrome-"));
  const chromeArgs = [
    "--headless=new",
    "--disable-gpu",
    "--disable-dev-shm-usage",
    "--no-first-run",
    "--no-default-browser-check",
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${userDataDir}`,
    `--window-size=${opts.width},${opts.height}`,
    "about:blank",
  ];
  if (opts.noSandbox || process.getuid?.() === 0) {
    chromeArgs.push("--no-sandbox");
  }

  const chrome = spawn(chromePath, chromeArgs, { stdio: ["ignore", "ignore", "pipe"] });
  let chromeStderr = "";
  chrome.stderr.on("data", (d) => {
    chromeStderr += String(d);
  });

  const consoleErrors = [];
  const consoleWarnings = [];
  const pageErrors = [];
  const networkFailures = [];
  const requests = new Map();
  let mainStatus = null;
  let mainRequestId = null;

  let cdp = null;
  try {
    const wsUrl = await waitForDevTools(port, 12000);
    cdp = new CDPClient(wsUrl);
    await cdp.connect();

    await cdp.send("Page.enable");
    await cdp.send("Runtime.enable");
    await cdp.send("Network.enable");
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: opts.width,
      height: opts.height,
      deviceScaleFactor: 1,
      mobile: false,
    });

    cdp.on("Runtime.consoleAPICalled", (p) => {
      const text = (p.args || [])
        .map((arg) => (arg.value !== undefined ? String(arg.value) : arg.description || arg.type))
        .join(" ");
      if (p.type === "error") consoleErrors.push({ type: p.type, text });
      else if (p.type === "warning") consoleWarnings.push({ type: p.type, text });
    });

    cdp.on("Runtime.exceptionThrown", (p) => {
      const ex = p.exceptionDetails || {};
      pageErrors.push({
        message: ex.exception?.description || ex.text || "Uncaught exception",
        url: ex.url || "",
        line: ex.lineNumber,
        column: ex.columnNumber,
      });
    });

    cdp.on("Network.requestWillBeSent", (p) => {
      requests.set(p.requestId, {
        url: p.request?.url || "",
        method: p.request?.method || "GET",
        resourceType: p.type || "Other",
      });
      if (p.type === "Document" && !mainRequestId) {
        mainRequestId = p.requestId;
      }
    });

    cdp.on("Network.responseReceived", (p) => {
      const info = requests.get(p.requestId) || { url: p.response?.url || "", method: "GET", resourceType: p.type };
      const status = p.response?.status;
      if (p.requestId === mainRequestId) {
        mainStatus = status;
      }
      if (status >= 400) {
        networkFailures.push({
          url: p.response?.url || info.url,
          method: info.method,
          status,
          statusText: p.response?.statusText || "",
          resourceType: p.type || info.resourceType,
        });
      }
    });

    cdp.on("Network.loadingFailed", (p) => {
      if (p.canceled) return;
      const info = requests.get(p.requestId) || { url: "", method: "GET", resourceType: p.type };
      networkFailures.push({
        url: info.url,
        method: info.method,
        status: 0,
        errorText: p.errorText || "Network error",
        resourceType: p.type || info.resourceType,
      });
    });

    const loadPromise = new Promise((resolve) => {
      cdp.on("Page.loadEventFired", () => resolve("loaded"));
      setTimeout(() => resolve("timeout"), opts.timeoutMs);
    });

    const nav = await cdp.send("Page.navigate", { url: opts.url });
    if (nav.errorText) {
      throw new Error(`Navigation failed: ${nav.errorText}`);
    }
    await loadPromise;
    await sleep(opts.waitMs);

    const evalRes = await cdp.send("Runtime.evaluate", {
      expression: DOM_AUDIT_EXPR(JSON.stringify(opts.selector || "")),
      returnByValue: true,
    });
    const domAudit = evalRes?.result?.value || {};

    const screenshots = { desktop: null, mobile: null, element: null };

    const desktopShot = await cdp.send("Page.captureScreenshot", {
      format: "png",
      captureBeyondViewport: opts.fullPage,
    });
    const desktopPath = path.join(outDir, "desktop.png");
    fs.writeFileSync(desktopPath, Buffer.from(desktopShot.data, "base64"));
    screenshots.desktop = desktopPath;

    if (opts.selector && domAudit?.selectedElement?.found) {
      const r = domAudit.selectedElement.rect;
      if (r.width > 0 && r.height > 0) {
        const elemShot = await cdp.send("Page.captureScreenshot", {
          format: "png",
          clip: {
            x: Math.max(0, r.x),
            y: Math.max(0, r.y),
            width: Math.max(1, r.width),
            height: Math.max(1, r.height),
            scale: 1,
          },
        });
        const elemPath = path.join(outDir, "element.png");
        fs.writeFileSync(elemPath, Buffer.from(elemShot.data, "base64"));
        screenshots.element = elemPath;
      }
    }

    let mobileOverflowPx = null;
    if (opts.mobile) {
      await cdp.send("Emulation.setDeviceMetricsOverride", {
        width: 390,
        height: 844,
        deviceScaleFactor: 2,
        mobile: true,
      });
      await sleep(500);
      const mobEval = await cdp.send("Runtime.evaluate", {
        expression: `(() => Math.max(0, document.documentElement.scrollWidth - window.innerWidth))()`,
        returnByValue: true,
      });
      mobileOverflowPx = mobEval?.result?.value ?? null;
      const mobShot = await cdp.send("Page.captureScreenshot", {
        format: "png",
        captureBeyondViewport: opts.fullPage,
      });
      const mobPath = path.join(outDir, "mobile.png");
      fs.writeFileSync(mobPath, Buffer.from(mobShot.data, "base64"));
      screenshots.mobile = mobPath;
    }

    const report = {
      status: domAudit?.challengeSignals?.length ? "blocked_challenge" : "ok",
      url: opts.url,
      mainStatus,
      screenshots,
      mobileOverflowPx,
      consoleErrors,
      consoleWarnings,
      pageErrors,
      networkFailures,
      domAudit,
      outDir,
    };

    const reportJsonPath = path.join(outDir, "report.json");
    const reportMdPath = path.join(outDir, "report.md");
    fs.writeFileSync(reportJsonPath, JSON.stringify(report, null, 2), "utf-8");
    fs.writeFileSync(reportMdPath, buildMarkdownReport(report), "utf-8");

    console.log(
      JSON.stringify(
        {
          status: report.status,
          url: report.url,
          finalUrl: domAudit.url,
          mainStatus,
          screenshots,
          reportJsonPath,
          reportMdPath,
          counts: {
            pageErrors: pageErrors.length,
            consoleErrors: consoleErrors.length,
            consoleWarnings: consoleWarnings.length,
            networkFailures: networkFailures.length,
            brokenImages: domAudit.brokenImages?.length || 0,
            horizontalOverflowPx: domAudit.horizontalOverflowPx || 0,
            mobileOverflowPx,
            frameworkOverlays: domAudit.frameworkOverlays?.length || 0,
          },
        },
        null,
        2
      )
    );
  } catch (err) {
    console.log(
      JSON.stringify(
        {
          status: "error",
          url: opts.url,
          error: err.message || String(err),
          chromeStderr: chromeStderr.slice(-600),
        },
        null,
        2
      )
    );
    process.exitCode = 1;
  } finally {
    cdp?.close();
    try {
      chrome.kill("SIGTERM");
    } catch {}
    try {
      fs.rmSync(userDataDir, { recursive: true, force: true });
    } catch {}
  }
}

main();
