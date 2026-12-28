// Sub-pixel rounding can report a 1-2px overflow that nobody can see.
export const OVERFLOW_TOLERANCE_PX = 2;

const CHECKS = {
  exceptions: (r) => r.pageErrors.length > 0,
  console: (r) => r.consoleErrors.length > 0,
  overlays: (r) => r.domAudit.frameworkOverlays.length > 0,
  network: (r) => r.networkFailures.length > 0,
  images: (r) => r.domAudit.brokenImages.length > 0,
  overflow: (r) =>
    Math.max(r.domAudit.horizontalOverflowPx, r.mobileAudit?.horizontalOverflowPx ?? 0) >
    OVERFLOW_TOLERANCE_PX,
  a11y: (r) => r.accessibility.issues.length > 0,
};

const GROUPS = {
  errors: ["exceptions", "console", "overlays"],
  all: Object.keys(CHECKS),
};

export function expandChecks(list) {
  const names = list.split(",").map((name) => name.trim()).filter(Boolean);
  const expanded = names.flatMap((name) => GROUPS[name] ?? [name]);
  const unknown = expanded.filter((name) => !Object.hasOwn(CHECKS, name));
  if (unknown.length) {
    const known = [...Object.keys(CHECKS), ...Object.keys(GROUPS)].join(", ");
    throw new Error(`--fail-on does not know "${unknown.join(", ")}". Use: ${known}`);
  }
  return [...new Set(expanded)];
}

export function findFailedChecks(report, checks) {
  const failed = checks.filter((name) => CHECKS[name](report));
  // A challenge page hides the real page, so its clean checks prove nothing.
  if (checks.length && report.status === "blocked_challenge") failed.push("blocked_challenge");
  return failed;
}
