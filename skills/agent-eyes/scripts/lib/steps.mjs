import { setTimeout as sleep } from "node:timers/promises";

const MAX_STEP_WAIT_MS = 10000;

// Runs inside the page.
function locate(selector) {
  const el = document.querySelector(selector);
  if (!el) return { problem: "matches no element" };
  el.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
  const rect = el.getBoundingClientRect();
  if (!rect.width || !rect.height || getComputedStyle(el).visibility !== "visible") {
    return { problem: "is not visible" };
  }
  const x = rect.x + rect.width / 2;
  const y = rect.y + rect.height / 2;
  const hit = document.elementFromPoint(x, y);
  const reachable = hit && (el.contains(hit) || hit.closest("label")?.control === el);
  const coveredBy = reachable ? null : (hit?.cloneNode(false).outerHTML.slice(0, 160) ?? "nothing");
  return { x, y, coveredBy };
}

// Runs inside the page.
function focusAndSelect(selector) {
  const el = document.querySelector(selector);
  if (!el?.matches("input, textarea") && !el?.isContentEditable) {
    throw new Error("--type needs an input, textarea, or contenteditable element");
  }
  el.focus();
  if (el.isContentEditable) getSelection().selectAllChildren(el);
  else el.select();
}

const isMidNavigation = (err) => /context was destroyed|Cannot find.*context/i.test(err.message);

async function pollPage(cdp, timeoutMs, isDone, fn, ...args) {
  const deadline = Date.now() + timeoutMs;
  let last;
  do {
    try {
      last = await cdp.callInPage(fn, ...args);
      if (isDone(last)) return last;
    } catch (err) {
      if (!isMidNavigation(err)) throw err;
    }
    await sleep(100);
  } while (Date.now() < deadline);
  return last;
}

export async function waitUntilLoaded(cdp, timeoutMs) {
  const isLoaded = (state) => state === "complete";
  return isLoaded(await pollPage(cdp, timeoutMs, isLoaded, () => document.readyState));
}

async function click(cdp, { x, y }) {
  const button = { x, y, button: "left", clickCount: 1 };
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", ...button });
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", ...button });
}

async function runStep(cdp, { action, selector, text }, timeoutMs) {
  const needsPointer = action !== "wait-for";
  const isReady = (target) => !target.problem && !(needsPointer && target.coveredBy);
  const target = await pollPage(cdp, timeoutMs, isReady, locate, selector);
  if (!target) throw new Error("the page was still navigating");
  if (!isReady(target)) {
    throw new Error(`"${selector}" ${target.problem ?? `is covered by ${target.coveredBy}`}`);
  }
  if (action === "click") await click(cdp, target);
  if (action === "type") {
    await cdp.callInPage(focusAndSelect, selector);
    await cdp.send("Input.insertText", { text });
  }
  if (needsPointer) {
    // Give a navigation or re-render the chance to begin before checking that it finished.
    await sleep(150);
    await waitUntilLoaded(cdp, timeoutMs);
  }
}

/** Run steps in order, stopping at the first failure. Typed text is never recorded. */
export async function runSteps(cdp, steps, timeoutMs) {
  const results = [];
  for (const step of steps) {
    const result = { action: step.action, selector: step.selector, ok: true };
    results.push(result);
    try {
      await runStep(cdp, step, Math.min(timeoutMs, MAX_STEP_WAIT_MS));
    } catch (err) {
      Object.assign(result, { ok: false, error: err.message });
      break;
    }
  }
  return results;
}
