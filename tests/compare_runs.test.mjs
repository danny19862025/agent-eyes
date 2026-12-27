import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { inspect, runScript, startServer, tempDir } from "./helpers.mjs";

let encodePng;
let decodePng;
before(async () => {
  ({ encodePng, decodePng } = await import("../skills/agent-eyes/scripts/lib/png.mjs"));
});

const EMPTY = {
  status: "ok",
  url: "http://localhost:3000/",
  warnings: [],
  pageErrors: [],
  consoleErrors: [],
  networkFailures: [],
  mobileAudit: null,
  accessibility: { issues: [] },
  domAudit: { brokenImages: [], frameworkOverlays: [], horizontalOverflowPx: 0 },
};

function solid(width, height, [r, g, b]) {
  const data = Buffer.alloc(width * height * 4);
  for (let i = 0; i < data.length; i += 4) data.set([r, g, b, 255], i);
  return { width, height, data };
}

function writeRun(overrides, image = solid(10, 10, [255, 255, 255])) {
  const dir = tempDir();
  fs.writeFileSync(path.join(dir, "report.json"), JSON.stringify({ ...EMPTY, ...overrides }));
  fs.writeFileSync(path.join(dir, "desktop.png"), encodePng(image));
  return dir;
}

const keys = (items) => items.map((i) => i.key);

describe("compare_runs", () => {
  it("separates fixed, new and remaining issues", async () => {
    const before = writeRun({
      pageErrors: [{ message: "TypeError: a" }],
      consoleErrors: [{ text: "still here" }],
    });
    const after = writeRun({
      consoleErrors: [{ text: "still here" }, { text: "brand new" }],
    });
    const { json, code } = await runScript("compare_runs.mjs", [before, after]);
    assert.equal(code, 0);
    assert.deepEqual(keys(json.fixed), ["TypeError: a"]);
    assert.deepEqual(keys(json.new), ["brand new"]);
    assert.deepEqual(keys(json.remaining), ["still here"]);
    assert.ok(fs.existsSync(path.join(after, "comparison.md")));
  });

  it("matches the same issue across ports, line numbers and cache-busting queries", async () => {
    const before = writeRun({
      pageErrors: [{ message: "Error: x\n at http://localhost:3000/a.js?t=1:10:5" }],
      networkFailures: [{ method: "GET", status: 404, url: "http://localhost:3000/a.png?t=1" }],
    });
    const after = writeRun({
      url: "http://localhost:4000/",
      pageErrors: [{ message: "Error: x\n at http://localhost:4000/a.js?t=2:12:5" }],
      networkFailures: [{ method: "GET", status: 404, url: "http://localhost:4000/a.png?t=2" }],
    });
    const { json } = await runScript("compare_runs.mjs", [before, after]);
    assert.deepEqual([json.fixed.length, json.new.length, json.remaining.length], [0, 0, 2]);
  });

  it("does not call mobile overflow fixed when mobile was not captured again", async () => {
    const before = writeRun({ mobileAudit: { horizontalOverflowPx: 50, overflowingElements: [] } });
    const { json } = await runScript("compare_runs.mjs", [before, writeRun({})]);
    assert.deepEqual(json.fixed, []);
    assert.match(json.warnings.join(), /mobile/i);
  });

  it("warns when a run did not finish cleanly", async () => {
    const { json } = await runScript("compare_runs.mjs", [writeRun({}), writeRun({ status: "blocked_challenge" })]);
    assert.match(json.warnings.join(), /blocked_challenge/);
  });

  it("measures changed pixels and writes a diff image", async () => {
    const changed = solid(10, 10, [255, 255, 255]);
    for (let i = 0; i < 100; i += 4) changed.data.set([0, 0, 0, 255], i);
    const after = writeRun({}, changed);
    const { json } = await runScript("compare_runs.mjs", [writeRun({}), after]);
    assert.equal(json.screenshots[0].changedPercent, 25);
    const diff = decodePng(fs.readFileSync(json.screenshots[0].diffPath));
    assert.deepEqual([...diff.data.subarray(0, 3)], [255, 0, 0]);
  });

  it("counts the area added by a taller screenshot", async () => {
    const after = writeRun({}, solid(10, 20, [255, 255, 255]));
    const { json } = await runScript("compare_runs.mjs", [writeRun({}), after]);
    assert.equal(json.screenshots[0].changedPercent, 50);
  });

  it("compares desktop captures that have no web report", async () => {
    const dirs = [tempDir(), tempDir()];
    for (const dir of dirs) fs.writeFileSync(path.join(dir, "capture.png"), encodePng(solid(4, 4, [1, 2, 3])));
    const { json, code } = await runScript("compare_runs.mjs", dirs);
    assert.equal(code, 0);
    assert.equal(json.screenshots[0].changedPercent, 0);
  });

  it("exits 3 with --fail-on-new when there is a new issue", async () => {
    const after = writeRun({ consoleErrors: [{ text: "brand new" }] });
    const { code } = await runScript("compare_runs.mjs", [writeRun({}), after, "--fail-on-new"]);
    assert.equal(code, 3);
  });

  it("reports a folder without a capture", async () => {
    const { code, json } = await runScript("compare_runs.mjs", [tempDir(), writeRun({})]);
    assert.equal(code, 1);
    assert.match(json.error, /no capture/i);
  });
});

describe("compare_runs with real captures", () => {
  let server;
  before(async () => (server = await startServer()));
  after(() => server.close());

  it("sees a fixed overflow", async () => {
    const [before, after] = await Promise.all(
      ["/wide", "/plain"].map((page) => inspect(server.url + page, ["--mobile"]))
    );
    const { json } = await runScript("compare_runs.mjs", [before.outDir, after.outDir]);
    assert.deepEqual(json.fixed.map((i) => i.category), ["overflow"]);
    assert.ok(json.screenshots.some((s) => s.name === "mobile" && s.changedPercent > 0));
  });
});
