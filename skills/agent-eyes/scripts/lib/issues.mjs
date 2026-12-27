import { OVERFLOW_TOLERANCE_PX } from "./checks.mjs";

/** Drop the parts of a message that change between runs of the same bug. */
function stableText(text, origin) {
  return text
    .split("\n")[0]
    .replaceAll(origin, "")
    .replace(/([?&])(?:t|v|_|ts)=[^&\s"')]*/g, "")
    .replace(/:\d+:\d+/g, "")
    .slice(0, 300);
}

function overflowIssue(name, audit) {
  const px = audit?.horizontalOverflowPx ?? 0;
  return px > OVERFLOW_TOLERANCE_PX ? [{ category: "overflow", key: name, detail: `${px}px` }] : [];
}

/** Flatten a report into issues with keys that match the same problem in another run. */
export function listIssues(report) {
  const origin = URL.parse(report.url)?.origin ?? report.url;
  const issue = (category, text, detail = "") => ({ category, key: stableText(text, origin), detail });
  const { domAudit } = report;
  const issues = [
    ...report.pageErrors.map((e) => issue("exception", e.message)),
    ...report.consoleErrors.map((e) => issue("console", e.text)),
    ...report.networkFailures.map((r) =>
      issue("network", `${r.status || r.errorText} ${r.method} ${r.url}`)
    ),
    ...domAudit.brokenImages.map((img) => issue("image", img.src)),
    ...domAudit.frameworkOverlays.map((o) => issue("overlay", `${o.type}: ${o.text}`)),
    ...overflowIssue("desktop", domAudit),
    ...overflowIssue("mobile", report.mobileAudit),
    ...(report.accessibility?.issues ?? []).map((i) => issue("a11y", `${i.rule} ${i.element}`, i.detail)),
  ];
  return new Map(issues.map((i) => [`${i.category} ${i.key}`, i]));
}

export function diffIssues(before, after) {
  const remaining = [...before.keys()].filter((id) => after.has(id));
  return {
    fixed: [...before].filter(([id]) => !after.has(id)).map(([, issue]) => issue),
    new: [...after].filter(([id]) => !before.has(id)).map(([, issue]) => issue),
    remaining: remaining.map((id) => {
      const was = before.get(id).detail;
      const { detail, ...issue } = after.get(id);
      return { ...issue, detail: was === detail ? detail : `${was} -> ${detail}` };
    }),
  };
}
