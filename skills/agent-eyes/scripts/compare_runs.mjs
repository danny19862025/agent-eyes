#!/usr/bin/env node
/**
 * Compares two capture folders: which issues were fixed, which are new, which
 * remain, and how much of each screenshot changed. Zero dependencies.
 */

import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { diffImages } from "./lib/image_diff.mjs";
import { diffIssues, listIssues } from "./lib/issues.mjs";
import { decodePng, encodePng } from "./lib/png.mjs";

const USAGE = `Usage: node compare_runs.mjs <before-dir> <after-dir> [options]

Compares folders written by inspect_web.mjs or capture_desktop.py.

Options:
  --out-dir <dir>   Where to write comparison.md, comparison.json, and diff images
                    (default: the after folder)
  --fail-on-new     Exit 3 if the after run has an issue the before run did not

Exit codes: 0 compared, 1 error, 3 --fail-on-new found a new issue
`;

const SCREENSHOTS = ["desktop", "mobile", "element", "capture"];

function loadRun(dir) {
  const reportPath = path.join(dir, "report.json");
  const report = fs.existsSync(reportPath) ? JSON.parse(fs.readFileSync(reportPath, "utf8")) : null;
  const images = SCREENSHOTS.filter((name) => fs.existsSync(path.join(dir, `${name}.png`)));
  if (!report && !images.length) throw new Error(`No capture found in ${dir}`);
  return { dir, report, images };
}

function compareReports(before, after) {
  const warnings = [];
  for (const [name, report] of Object.entries({ before, after })) {
    if (report.status !== "ok") warnings.push(`The ${name} run ended as "${report.status}", so missing issues may only be hidden.`);
    warnings.push(...(report.warnings ?? []).map((text) => `${name}: ${text}`));
  }
  const [beforePath, afterPath] = [before, after].map((r) => URL.parse(r.url)?.pathname);
  if (beforePath !== afterPath) warnings.push(`The runs inspected different pages: ${beforePath} and ${afterPath}.`);

  const [beforeIssues, afterIssues] = [listIssues(before), listIssues(after)];
  if (Boolean(before.mobileAudit) !== Boolean(after.mobileAudit)) {
    warnings.push("Only one run used --mobile, so mobile overflow was not compared.");
    beforeIssues.delete("overflow mobile");
    afterIssues.delete("overflow mobile");
  }
  return { warnings, ...diffIssues(beforeIssues, afterIssues) };
}

function compareScreenshots(before, after, outDir) {
  return before.images
    .filter((name) => after.images.includes(name))
    .map((name) => {
      const [was, now] = [before, after].map((run) =>
        decodePng(fs.readFileSync(path.join(run.dir, `${name}.png`)))
      );
      const { changedPercent, image } = diffImages(was, now);
      const diffPath = path.join(outDir, `diff-${name}.png`);
      fs.writeFileSync(diffPath, encodePng(image));
      return { name, changedPercent, diffPath };
    });
}

function buildMarkdown(result) {
  const list = (title, issues) => [
    `## ${title} (${issues.length})`,
    ...issues.map((i) => `- [${i.category}] ${i.key}${i.detail ? ` (${i.detail})` : ""}`),
    "",
  ];
  return [
    "# Before / After Comparison",
    "",
    ...result.warnings.map((text) => `> Warning: ${text}`),
    "",
    ...list("New", result.new),
    ...list("Remaining", result.remaining),
    ...list("Fixed", result.fixed),
    "## Screenshots",
    ...result.screenshots.map((s) => `- ${s.name}: ${s.changedPercent}% changed (\`${s.diffPath}\`)`),
    "",
  ].join("\n");
}

function main() {
  const { values, positionals } = parseArgs({
    options: {
      help: { type: "boolean", short: "h", default: false },
      "out-dir": { type: "string" },
      "fail-on-new": { type: "boolean", default: false },
    },
    allowPositionals: true,
  });
  if (values.help || positionals.length !== 2) {
    console.log(USAGE);
    return values.help ? 0 : 1;
  }
  const [before, after] = positionals.map((dir) => loadRun(path.resolve(dir)));
  if (Boolean(before.report) !== Boolean(after.report)) {
    throw new Error("Cannot compare a web run with a desktop capture");
  }
  const outDir = path.resolve(values["out-dir"] ?? after.dir);
  fs.mkdirSync(outDir, { recursive: true });

  const issues = before.report
    ? compareReports(before.report, after.report)
    : { warnings: [], fixed: [], new: [], remaining: [] };
  const result = { status: "ok", ...issues, screenshots: compareScreenshots(before, after, outDir) };
  fs.writeFileSync(path.join(outDir, "comparison.json"), JSON.stringify(result, null, 2));
  fs.writeFileSync(path.join(outDir, "comparison.md"), buildMarkdown(result));
  console.log(JSON.stringify(result, null, 2));
  return values["fail-on-new"] && result.new.length ? 3 : 0;
}

try {
  process.exitCode = main();
} catch (err) {
  console.log(JSON.stringify({ status: "error", error: err.message }, null, 2));
  process.exitCode = 1;
}
