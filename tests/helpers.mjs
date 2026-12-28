import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const SCRIPTS = fileURLToPath(new URL("../skills/agent-eyes/scripts/", import.meta.url));

const HEAD =
  '<!doctype html><html lang="en"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Fixture</title>';

const PAGES = {
  "/plain": "<h1>Hello</h1>",
  "/wide": '<style>body{margin:0}</style><div id="wide" style="width:700px;height:50px">wide</div>',
  "/tall":
    '<style>body{margin:0}</style><div style="height:3000px"></div><div id="low" style="width:200px;height:100px;background:#f00"></div>',
  "/alert": '<h1>Behind</h1><script>alert("saved")</script>',
  "/throws": "\n<script>\nmissingFunction();\n</script>",
  "/csp": '<img alt="x" src="http://127.0.0.1:1/x.png">',
  "/next-idle": "<h1>Fine</h1><nextjs-portal></nextjs-portal>",
  "/next-error": `<nextjs-portal><template shadowrootmode="open"><style>.noise{}</style>
    <div data-nextjs-dialog>Build failed</div></template></nextjs-portal>`,
  "/contact": `<h1>Contact us</h1><iframe title="captcha" src="/plain?recaptcha"></iframe>`,
  "/empty-src": '<img alt="" src=""><img alt="" src="  "><img alt="" src="/missing.png">',
  "/challenge": "<p>Verify you are human</p>",
  "/form": `<label>Email <input id="email" name="email"></label><button id="go">Go</button><p id="done" hidden></p>
    <script>document.querySelector("#go").onclick = () => setTimeout(() => {
      done.textContent = "Hi " + email.value; done.hidden = false; }, 300);</script>`,
  "/covered":
    '<button id="go">Go</button><div id="veil" style="position:fixed;inset:0">veil</div>',
  "/link": '<a id="next" href="/form">Next</a>',
  "/a11y-bad": `<img src="data:image/gif;base64,R0lGODlhAQABAAAAACwAAAAAAQABAAA=">
    <input id="nolabel"><button id="noname"></button>
    <p id="faint" style="color:#bbb;background:#fff">faint words</p>`,
  "/a11y-good": `<img alt="" src="data:image/gif;base64,R0lGODlhAQABAAAAACwAAAAAAQABAAA=">
    <label for="a">Name</label><input id="a"><button aria-label="Close"></button>
    <p style="color:#222;background:#fff">clear words</p>
    <h1 style="color:#888">Large heading</h1>`,
};

export async function startServer() {
  const server = http.createServer((req, res) => {
    const { pathname } = new URL(req.url, "http://localhost");
    if (pathname === "/hang") return;
    const headers = { "content-type": "text/html" };
    if (pathname === "/csp") headers["content-security-policy"] = "img-src 'self'";
    res.writeHead(pathname in PAGES ? 200 : 404, headers);
    res.end(pathname in PAGES ? HEAD + PAGES[pathname] : "not found");
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}

process.setMaxListeners(0);

export function tempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agent-eyes-test-"));
  process.once("exit", () => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

export function runScript(name, args, { env = {}, cwd, killAfterMs = 40000 } = {}) {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const child = spawn(process.execPath, [path.join(SCRIPTS, name), ...args], {
      env: { ...process.env, ...env },
      cwd,
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    const killer = setTimeout(() => child.kill("SIGTERM"), killAfterMs);
    child.on("error", reject);
    child.on("close", (code) => {
      clearTimeout(killer);
      const json = stdout.trimStart().startsWith("{") ? JSON.parse(stdout) : null;
      resolve({ code, json, stdout, stderr, ms: Date.now() - started });
    });
  });
}

export async function inspect(url, args = [], options = {}) {
  const outDir = options.outDir ?? tempDir();
  const sandbox = process.env.CI ? ["--no-sandbox"] : [];
  const run = await runScript("inspect_web.mjs", [url, "--out-dir", outDir, ...sandbox, ...args], options);
  const reportPath = path.join(outDir, "report.json");
  const report = fs.existsSync(reportPath) ? JSON.parse(fs.readFileSync(reportPath, "utf8")) : null;
  return { ...run, outDir, report };
}
