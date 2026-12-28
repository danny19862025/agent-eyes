const MAX_LISTED = 20;

function section(title, items, format) {
  if (!items.length) return [];
  const lines = items.slice(0, MAX_LISTED).map((item) => `- ${format(item)}`);
  if (items.length > MAX_LISTED) lines.push(`- ...and ${items.length - MAX_LISTED} more in report.json`);
  return [`## ${title}`, ...lines, ""];
}

function formatOverflow(el) {
  const classes = el.className.trim() ? `.${el.className.trim().split(/\s+/).join(".")}` : "";
  const name = `${el.tag}${el.id ? `#${el.id}` : ""}${classes}`;
  return `\`<${name}>\` right=${el.right}px > viewport=${el.viewportWidth}px`;
}

function formatStep(step) {
  return `${step.ok ? "ok" : "**failed**"} \`${step.action} ${step.selector}\`${step.error ? `: ${step.error}` : ""}`;
}

export function countIssues(report) {
  const { domAudit } = report;
  return {
    pageErrors: report.pageErrors.length,
    consoleErrors: report.consoleErrors.length,
    consoleWarnings: report.consoleWarnings.length,
    networkFailures: report.networkFailures.length,
    brokenImages: domAudit.brokenImages.length,
    horizontalOverflowPx: domAudit.horizontalOverflowPx,
    mobileOverflowPx: report.mobileAudit?.horizontalOverflowPx ?? null,
    frameworkOverlays: domAudit.frameworkOverlays.length,
    accessibilityIssues: report.accessibility.issues.length,
  };
}

function headerLines(report, counts) {
  const { screenshots } = report;
  const lines = [
    "# Web Inspection Report",
    "",
    `- **Status**: ${report.status}`,
    `- **Target URL**: ${report.url}`,
    `- **Final URL**: ${report.domAudit.url}`,
    `- **Page Title**: ${report.domAudit.title || "(empty)"}`,
    `- **Main Document HTTP Status**: ${report.mainStatus ?? "unknown"}`,
  ];
  for (const [name, file] of Object.entries(screenshots)) {
    if (file) lines.push(`- **${name[0].toUpperCase()}${name.slice(1)} Screenshot**: \`${file}\``);
  }
  lines.push(
    "",
    "## Issues Summary",
    `- **Uncaught JS Exceptions**: ${counts.pageErrors}`,
    `- **Console Errors**: ${counts.consoleErrors}`,
    `- **Console Warnings**: ${counts.consoleWarnings}`,
    `- **Failed Network Requests**: ${counts.networkFailures}`,
    `- **Broken Images**: ${counts.brokenImages}`,
    `- **Horizontal Overflow (Desktop)**: ${counts.horizontalOverflowPx}px`
  );
  if (counts.mobileOverflowPx !== null) {
    lines.push(`- **Horizontal Overflow (Mobile)**: ${counts.mobileOverflowPx}px`);
  }
  lines.push(
    `- **Framework Error Overlays**: ${counts.frameworkOverlays}`,
    `- **Accessibility Issues**: ${counts.accessibilityIssues}`,
    ""
  );
  return lines;
}

export function buildMarkdownReport(report) {
  const { domAudit } = report;
  const lines = [
    ...headerLines(report, countIssues(report)),
    ...section("Warnings", report.warnings, (text) => text),
    ...section("Steps", report.steps, formatStep),
  ];
  for (const overlay of domAudit.frameworkOverlays) {
    lines.push(`## ${overlay.type}`, "```text", overlay.text, "```", "");
  }
  lines.push(
    ...section("Uncaught JS Exceptions", report.pageErrors, (e) => `\`${e.message}\` (${e.url || "unknown"}:${e.line})`),
    ...section("Console Errors", report.consoleErrors, (e) => `[${e.type}] ${e.text}`),
    ...section(
      "Failed Network Requests",
      report.networkFailures,
      (r) => `**${r.status || r.errorText}** \`${r.method} ${r.url}\` (${r.resourceType || "Other"})`
    ),
    ...section("Dialogs", report.dialogs, (d) => `${d.type}: ${d.message}`),
    ...section("Broken Images", domAudit.brokenImages, (img) => `\`src="${img.src}"\` (alt: "${img.alt}")`),
    ...section("Horizontal Overflow Offenders (Desktop)", domAudit.overflowingElements, formatOverflow),
    ...section("Horizontal Overflow Offenders (Mobile)", report.mobileAudit?.overflowingElements ?? [], formatOverflow),
    ...section("Accessibility Issues", report.accessibility.issues, (i) => `[${i.rule}] ${i.detail}: \`${i.element}\``)
  );
  if (domAudit.selectedElement) {
    lines.push("## Selected Element Inspection", "```json", JSON.stringify(domAudit.selectedElement, null, 2), "```", "");
  }
  return lines.join("\n");
}
