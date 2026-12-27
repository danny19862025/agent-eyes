#!/usr/bin/env node
/**
 * Opens a URL in headless Chrome over CDP, optionally clicks and types, then
 * saves screenshots and a report of what is visibly or silently broken.
 *
 * Zero dependencies: needs Node.js >= 22 and a local Chrome, Chromium, or Edge.
 */

import fs from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { auditContrast, auditLabels } from "./lib/accessibility.mjs";
import { Browser } from "./lib/browser.mjs";
import { OVERFLOW_TOLERANCE_PX, findFailedChecks } from "./lib/checks.mjs";
import { collectEvents } from "./lib/collector.mjs";
import { USAGE, parseOptions } from "./lib/options.mjs";
import { auditContent, auditLayout, findErrorOverlays, inspectElement } from "./lib/page_audit.mjs";
import { buildMarkdownReport, countIssues } from "./lib/report.mjs";
import { runSteps, waitUntilLoaded } from "./lib/steps.mjs";

const OUTPUT_FILES = [
  "desktop.png", "mobile.png", "element.png", "report.json", "report.md",
  "comparison.json", "comparison.md", "diff-desktop.png", "diff-mobile.png", "diff-element.png",
];
const MAX_ISSUES_PER_RULE_GROUP = 200;
const BLOCKING_STATUSES = new Set([401, 403, 429, 503]);

function printJson(value) {
  console.log(JSON.stringify(value, null, 2));
}

/** Create the output folder and drop results of an earlier run, so they cannot pass for new ones. */
function prepareOutDir(requested) {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const outDir = path.resolve(requested || path.join(".agent-eyes", `web-${stamp}`));
  fs.mkdirSync(outDir, { recursive: true });
  for (const name of OUTPUT_FILES) fs.rmSync(path.join(outDir, name), { force: true });
  return outDir;
}

function setViewport(cdp, width, height, mobile) {
  return cdp.send("Emulation.setDeviceMetricsOverride", {
    width,
    height,
    deviceScaleFactor: mobile ? 2 : 1,
    mobile,
  });
}

async function screenshot(cdp, file, params) {
  const { data } = await cdp.send("Page.captureScreenshot", { format: "png", ...params });
  fs.writeFileSync(file, Buffer.from(data, "base64"));
  return file;
}

async function openPage(cdp, opts, warnings) {
  const nav = await cdp.send("Page.navigate", { url: opts.url }, opts.timeoutMs);
  if (nav.errorText) throw new Error(`Navigation failed: ${nav.errorText}`);
  if (!(await waitUntilLoaded(cdp, opts.timeoutMs))) {
    warnings.push(`Page was still loading after ${opts.timeoutMs}ms; results may be incomplete.`);
  }
}

async function inspectSelected(cdp, selector, outDir, warnings) {
  let selected;
  try {
    selected = await cdp.callInPage(inspectElement, selector);
  } catch (err) {
    warnings.push(`Could not inspect --selector "${selector}": ${err.message}`);
    return { selected: { found: false, selector, error: err.message }, shot: null };
  }
  if (!selected.found) {
    warnings.push(`--selector "${selector}" matches no element.`);
    return { selected, shot: null };
  }
  const { width, height } = selected.documentRect;
  if (!width || !height) return { selected, shot: null };
  const shot = await screenshot(cdp, path.join(outDir, "element.png"), {
    captureBeyondViewport: true,
    clip: { ...selected.documentRect, scale: 1 },
  });
  return { selected, shot };
}

async function captureMobile(cdp, outDir, fullPage) {
  await setViewport(cdp, 390, 844, true);
  await sleep(500);
  const audit = await cdp.callInPage(auditLayout, OVERFLOW_TOLERANCE_PX);
  const shot = await screenshot(cdp, path.join(outDir, "mobile.png"), { captureBeyondViewport: fullPage });
  return { audit, shot };
}

function pageStatus(steps, content, mainStatus) {
  if (steps.some((step) => !step.ok)) return "step_failed";
  const isBlocked =
    content.hasChallengeText || (content.hasCaptchaWidget && BLOCKING_STATUSES.has(mainStatus));
  return isBlocked ? "blocked_challenge" : "ok";
}

function isUnrequestedFavicon(failure, content) {
  return !content.declaresFavicon && URL.parse(failure.url)?.pathname === "/favicon.ico";
}

async function inspectPage(cdp, opts, outDir) {
  const warnings = [];
  for (const domain of ["Page", "Runtime", "Network", "Log"]) await cdp.send(`${domain}.enable`);
  await setViewport(cdp, opts.width, opts.height, false);
  const events = await collectEvents(cdp);

  await openPage(cdp, opts, warnings);
  const steps = await runSteps(cdp, opts.steps, opts.timeoutMs);
  await sleep(opts.waitMs);

  const content = await cdp.callInPage(auditContent);
  const domAudit = {
    ...content,
    ...(await cdp.callInPage(auditLayout, OVERFLOW_TOLERANCE_PX)),
    frameworkOverlays: await cdp.callInPage(findErrorOverlays),
    selectedElement: null,
  };
  const issues = [
    ...(await cdp.callInPage(auditLabels, MAX_ISSUES_PER_RULE_GROUP)),
    ...(await cdp.callInPage(auditContrast, MAX_ISSUES_PER_RULE_GROUP)),
  ];

  const screenshots = { desktop: null, mobile: null, element: null };
  screenshots.desktop = await screenshot(cdp, path.join(outDir, "desktop.png"), {
    captureBeyondViewport: opts.fullPage,
  });
  if (opts.selector) {
    const { selected, shot } = await inspectSelected(cdp, opts.selector, outDir, warnings);
    domAudit.selectedElement = selected;
    screenshots.element = shot;
  }
  let mobileAudit = null;
  if (opts.mobile) {
    const mobile = await captureMobile(cdp, outDir, opts.fullPage);
    mobileAudit = mobile.audit;
    screenshots.mobile = mobile.shot;
  }

  return {
    status: pageStatus(steps, content, events.mainStatus),
    url: opts.url,
    ...events,
    networkFailures: events.networkFailures.filter((f) => !isUnrequestedFavicon(f, content)),
    warnings,
    steps,
    screenshots,
    domAudit,
    mobileAudit,
    accessibility: { issues },
    outDir,
  };
}

function saveReport(report, outDir) {
  const reportJsonPath = path.join(outDir, "report.json");
  const reportMdPath = path.join(outDir, "report.md");
  fs.writeFileSync(reportJsonPath, JSON.stringify(report, null, 2));
  fs.writeFileSync(reportMdPath, buildMarkdownReport(report));
  return { reportJsonPath, reportMdPath };
}

/** Rejects on Ctrl+C or a kill, so the browser is still closed on the way out. */
function interruption() {
  return new Promise((_, reject) => {
    for (const [signal, exitCode] of [["SIGINT", 130], ["SIGTERM", 143]]) {
      process.once(signal, () => reject(Object.assign(new Error(`Interrupted by ${signal}`), { exitCode })));
    }
  });
}

async function run(opts) {
  const outDir = prepareOutDir(opts.outDir);
  const browser = await Browser.launch(opts);
  try {
    const report = await Promise.race([inspectPage(browser.cdp, opts, outDir), interruption()]);
    const failedChecks = findFailedChecks(report, opts.failOn);
    printJson({
      status: report.status,
      url: report.url,
      finalUrl: report.domAudit.url,
      mainStatus: report.mainStatus,
      screenshots: report.screenshots,
      ...saveReport(report, outDir),
      counts: countIssues(report),
      warnings: report.warnings,
      failedSteps: report.steps.filter((step) => !step.ok),
      failedChecks,
    });
    if (report.status === "step_failed") return 1;
    return failedChecks.length ? 3 : 0;
  } finally {
    await browser.close();
  }
}

try {
  const opts = parseOptions(process.argv.slice(2));
  if (opts.help || !opts.url) {
    console.log(USAGE);
    process.exitCode = opts.help ? 0 : 1;
  } else {
    process.exitCode = await run(opts);
  }
} catch (err) {
  printJson({ status: "error", error: err.message });
  process.exitCode = err.exitCode ?? 1;
}
