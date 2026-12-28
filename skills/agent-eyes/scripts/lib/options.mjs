import { parseArgs } from "node:util";
import { expandChecks } from "./checks.mjs";

export const USAGE = `Usage: node inspect_web.mjs <url> [options]

Options:
  --out-dir <dir>         Output directory (default: .agent-eyes/web-<timestamp>)
  --mobile                Also capture a mobile (390x844) screenshot and overflow check
  --full-page             Capture full scrollable page height
  --selector <css>        Inspect a specific element (rect, computed styles, screenshot)
  --wait-ms <ms>          Extra settle wait after load and steps (default: 1200)
  --timeout-ms <ms>       Navigation timeout; steps wait at most 10000 (default: 25000)
  --width <px>            Desktop viewport width (default: 1440)
  --height <px>           Desktop viewport height (default: 900)
  --no-sandbox            Pass --no-sandbox to Chromium (for restricted Linux containers)

Steps, run in the order given before capturing (repeatable):
  --click <css>           Click an element
  --type "<css> => <text>"  Replace the text of an input
  --wait-for <css>        Wait until an element is visible

Checks:
  --fail-on <list>        Exit 3 if any listed check finds issues. Comma-separated:
                          exceptions, console, overlays, network, images, overflow, a11y,
                          errors (exceptions + console + overlays), all

Exit codes: 0 captured, 1 error or failed step, 3 a --fail-on check found issues
`;

const STEP_ACTIONS = new Set(["click", "type", "wait-for"]);

const OPTION_TYPES = {
  help: { type: "boolean", short: "h", default: false },
  "out-dir": { type: "string", default: "" },
  mobile: { type: "boolean", default: false },
  "full-page": { type: "boolean", default: false },
  selector: { type: "string", default: "" },
  "wait-ms": { type: "string", default: "1200" },
  "timeout-ms": { type: "string", default: "25000" },
  width: { type: "string", default: "1440" },
  height: { type: "string", default: "900" },
  "no-sandbox": { type: "boolean", default: false },
  click: { type: "string", multiple: true },
  type: { type: "string", multiple: true },
  "wait-for": { type: "string", multiple: true },
  "fail-on": { type: "string", default: "" },
};

function wholeNumber(values, name, min) {
  const number = Number(values[name]);
  if (!Number.isInteger(number) || number < min) {
    throw new Error(`--${name} must be a whole number of at least ${min}, got "${values[name]}"`);
  }
  return number;
}

function parseStep({ name, value }) {
  if (name !== "type") return { action: name, selector: value };
  const split = value.indexOf("=>");
  if (split === -1) throw new Error(`--type must look like "<css> => <text>"`);
  return { action: name, selector: value.slice(0, split).trim(), text: value.slice(split + 2).trim() };
}

export function normalizeUrl(input) {
  if (/^([a-z][a-z0-9+.-]*:\/\/|about:|data:)/i.test(input)) return input;
  const host = input.split(/[/?#]/)[0].replace(/:\d+$/, "");
  const isLocal = /^(\[.*\]|[\d.]+|[^.]+|.*\.(local|localhost|test))$/i.test(host);
  return `${isLocal ? "http" : "https"}://${input}`;
}

export function parseOptions(argv) {
  const { values, positionals, tokens } = parseArgs({
    args: argv,
    options: OPTION_TYPES,
    allowPositionals: true,
    tokens: true,
  });
  if (positionals.length > 1) throw new Error(`Expected one URL, got: ${positionals.join(" ")}`);
  return {
    help: values.help,
    url: positionals.length ? normalizeUrl(positionals[0]) : "",
    outDir: values["out-dir"],
    mobile: values.mobile,
    fullPage: values["full-page"],
    selector: values.selector,
    waitMs: wholeNumber(values, "wait-ms", 0),
    timeoutMs: wholeNumber(values, "timeout-ms", 1),
    width: wholeNumber(values, "width", 1),
    height: wholeNumber(values, "height", 1),
    noSandbox: values["no-sandbox"],
    steps: tokens.filter((t) => t.kind === "option" && STEP_ACTIONS.has(t.name)).map(parseStep),
    failOn: expandChecks(values["fail-on"]),
  };
}
