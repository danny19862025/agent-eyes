import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { inspect, startServer, tempDir } from "./helpers.mjs";

let decodePng;
let server;
before(async () => {
  server = await startServer();
  ({ decodePng } = await import("../skills/agent-eyes/scripts/lib/png.mjs").catch(() => ({})));
});
after(() => server.close());

describe("inspect_web", { concurrency: 4 }, () => {
  it("exits soon after the page is captured, leaving no browser profile", async () => {
    const tmp = tempDir();
    const run = await inspect(`${server.url}/plain`, [], { env: { TMPDIR: tmp } });
    assert.equal(run.json.status, "ok");
    assert.ok(run.ms < 12000, `took ${run.ms}ms`);
    assert.deepEqual(fs.readdirSync(tmp), []);
  });

  it("ignores the browser's automatic favicon request", async () => {
    const { report } = await inspect(`${server.url}/plain`);
    assert.deepEqual(report.networkFailures, []);
  });

  it("measures mobile overflow and names the element", async () => {
    const { json, report } = await inspect(`${server.url}/wide`, ["--mobile"]);
    assert.equal(json.counts.mobileOverflowPx, 310);
    assert.equal(report.mobileAudit.overflowingElements[0].id, "wide");
  });

  it("dismisses dialogs and reports them", async () => {
    const { json, report } = await inspect(`${server.url}/alert`);
    assert.equal(json.status, "ok");
    assert.deepEqual(report.dialogs, [{ type: "alert", message: "saved" }]);
  });

  it("stops waiting for an unresponsive server at the timeout", async () => {
    const run = await inspect(`${server.url}/hang`, ["--timeout-ms", "1500"]);
    assert.equal(run.json.status, "error");
    assert.match(run.json.error, /timed out/i);
    assert.equal(run.code, 1);
    assert.ok(run.ms < 10000, `took ${run.ms}ms`);
  });

  it("cleans up the browser when interrupted", { skip: process.platform === "win32" }, async () => {
    const tmp = tempDir();
    const run = await inspect(`${server.url}/hang`, [], { env: { TMPDIR: tmp }, killAfterMs: 3000 });
    assert.equal(run.code, 143);
    assert.deepEqual(fs.readdirSync(tmp), []);
  });

  it("captures an element below the fold", async () => {
    const { outDir } = await inspect(`${server.url}/tall`, ["--selector", "#low"]);
    const { data, width, height } = decodePng(fs.readFileSync(path.join(outDir, "element.png")));
    assert.deepEqual([width, height], [200, 100]);
    assert.deepEqual([...data.subarray(0, 3)], [255, 0, 0]);
  });

  it("reports an invalid selector without losing the audit", async () => {
    const { json } = await inspect(`${server.url}/csp`, ["--selector", "div["]);
    assert.match(json.warnings.join(), /div\[/);
    assert.equal(json.counts.brokenImages, 1);
  });

  it("reports the real line of an exception", async () => {
    const { report } = await inspect(`${server.url}/throws`);
    assert.equal(report.pageErrors[0].line, 3);
  });

  it("includes browser-reported errors such as CSP violations", async () => {
    const { report } = await inspect(`${server.url}/csp`);
    assert.match(report.consoleErrors.map((e) => e.text).join(), /Content Security Policy/);
  });

  it("does not treat an idle Next.js portal as an error overlay", async () => {
    const { report } = await inspect(`${server.url}/next-idle`);
    assert.deepEqual(report.domAudit.frameworkOverlays, []);
  });

  it("reads the text of a Next.js error overlay", async () => {
    const { report } = await inspect(`${server.url}/next-error`);
    assert.equal(report.domAudit.frameworkOverlays[0].text, "Build failed");
  });

  it("does not treat a captcha widget on a normal page as a block", async () => {
    const { json } = await inspect(`${server.url}/contact`);
    assert.equal(json.status, "ok");
  });

  it("counts only images that have a source as broken", async () => {
    const { report } = await inspect(`${server.url}/empty-src`);
    assert.deepEqual(report.domAudit.brokenImages.map((img) => img.src), ["/missing.png"]);
  });

  it("reports a challenge page as blocked", async () => {
    const { json } = await inspect(`${server.url}/challenge`);
    assert.equal(json.status, "blocked_challenge");
  });

  it("accepts a URL without a scheme", async () => {
    const { json } = await inspect(`${server.url.replace("http://", "")}/plain`);
    assert.equal(json.finalUrl, `${server.url}/plain`);
  });

  it("removes results of an earlier run when it fails", async () => {
    const { outDir } = await inspect(`${server.url}/plain`);
    const second = await inspect("http://127.0.0.1:1/", [], { outDir });
    assert.equal(second.json.status, "error");
    assert.equal(second.report, null);
  });

  for (const args of [["--wat"], ["--width", "abc"], ["--fail-on", "nonsense"], ["--type", "#email"]]) {
    it(`rejects ${args.join(" ")}`, async () => {
      const run = await inspect(`${server.url}/plain`, args);
      assert.equal(run.code, 1);
      assert.ok(run.json.error.includes(args[0]), run.json.error);
    });
  }

  it("runs steps in order without recording typed text", async () => {
    const run = await inspect(`${server.url}/form`, [
      "--type", "input[name=email] => pw-Zed99", "--click", "#go", "--wait-for", "#done",
    ]);
    assert.equal(run.code, 0);
    assert.deepEqual(run.report.steps.map((s) => [s.action, s.ok]), [["type", true], ["click", true], ["wait-for", true]]);
    assert.match(run.report.domAudit.textExcerpt, /Hi pw-Zed99/);
    assert.doesNotMatch(JSON.stringify(run.report.steps), /Zed99/);
  });

  it("inspects the page a click navigates to", async () => {
    const { json } = await inspect(`${server.url}/link`, ["--click", "#next", "--wait-for", "#email"]);
    assert.equal(json.finalUrl, `${server.url}/form`);
  });

  it("explains a click blocked by another element and skips later steps", async () => {
    const run = await inspect(`${server.url}/covered`, ["--click", "#go", "--wait-for", "#never", "--timeout-ms", "2000"]);
    assert.equal(run.json.status, "step_failed");
    assert.equal(run.code, 1);
    assert.match(run.report.steps[0].error, /covered by.*veil/);
    assert.equal(run.report.steps.length, 1);
    assert.ok(fs.existsSync(path.join(run.outDir, "desktop.png")));
  });

  it("exits 3 when a --fail-on check has issues", async () => {
    const run = await inspect(`${server.url}/wide`, ["--mobile", "--fail-on", "errors,overflow"]);
    assert.equal(run.code, 3);
    assert.deepEqual(run.json.failedChecks, ["overflow"]);
  });

  it("exits 0 when --fail-on checks pass", async () => {
    const run = await inspect(`${server.url}/plain`, ["--mobile", "--fail-on", "all"]);
    assert.equal(run.code, 0, JSON.stringify(run.json));
  });

  it("finds missing alt text, labels, names and low contrast", async () => {
    const { report } = await inspect(`${server.url}/a11y-bad`);
    assert.deepEqual(report.accessibility.issues.map((i) => i.rule).sort(), [
      "contrast", "control-name", "image-alt", "input-label",
    ]);
  });

  it("accepts accessible markup", async () => {
    const { report } = await inspect(`${server.url}/a11y-good`);
    assert.deepEqual(report.accessibility.issues, []);
  });
});
