import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { CDPClient } from "./cdp.mjs";

const CHROME_CANDIDATES = [
  process.env.AGENT_EYES_BROWSER,
  process.env.CHROME_PATH,
  "/usr/bin/google-chrome",
  "/usr/bin/google-chrome-stable",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
  "/snap/bin/chromium",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
];

const STARTUP_TIMEOUT_MS = 12000;

function findChrome() {
  const found = CHROME_CANDIDATES.find((candidate) => candidate && fs.existsSync(candidate));
  if (!found) {
    throw new Error(
      "No Chrome/Chromium/Edge binary found. Install Chromium or set AGENT_EYES_BROWSER=/path/to/chrome."
    );
  }
  return found;
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

async function findPageSocket(port) {
  let response;
  try {
    response = await fetch(`http://127.0.0.1:${port}/json/list`);
  } catch {
    return null; // Refused until Chrome has opened its debugging port.
  }
  if (!response.ok) return null;
  const targets = await response.json();
  return targets.find((t) => t.type === "page" && t.webSocketDebuggerUrl)?.webSocketDebuggerUrl;
}

export class Browser {
  static async launch({ width, height, noSandbox }) {
    const browser = new Browser(findChrome());
    try {
      await browser.#start({ width, height, noSandbox });
    } catch (err) {
      await browser.close();
      throw err;
    }
    return browser;
  }

  constructor(executable) {
    this.executable = executable;
    this.userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "agent-eyes-chrome-"));
    this.stderr = "";
    this.exited = false;
  }

  async #start({ width, height, noSandbox }) {
    const port = await getFreePort();
    const args = [
      "--headless=new",
      "--disable-gpu",
      "--disable-dev-shm-usage",
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-background-networking",
      "--disable-component-update",
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${this.userDataDir}`,
      `--window-size=${width},${height}`,
    ];
    if (noSandbox || process.getuid?.() === 0) args.push("--no-sandbox");
    this.process = spawn(this.executable, [...args, "about:blank"], {
      stdio: ["ignore", "ignore", "pipe"],
    });
    this.process.stderr.on("data", (chunk) => (this.stderr = (this.stderr + chunk).slice(-4000)));
    this.exit = new Promise((resolve) => {
      const onEnd = (reason) => {
        this.exited = true;
        resolve(reason);
      };
      this.process.once("exit", (code, signal) => onEnd(`exit ${code ?? signal}`));
      this.process.once("error", (err) => onEnd(err.message));
    });
    this.cdp = new CDPClient(await this.#waitForPage(port));
    await this.cdp.connect();
  }

  async #waitForPage(port) {
    const deadline = Date.now() + STARTUP_TIMEOUT_MS;
    while (Date.now() < deadline) {
      if (this.exited) {
        throw new Error(`Chrome stopped during startup (${await this.exit}): ${this.stderr.slice(-600)}`);
      }
      const socket = await findPageSocket(port);
      if (socket) return socket;
      await sleep(100);
    }
    throw new Error("Timed out waiting for headless Chrome DevTools endpoint.");
  }

  async close() {
    if (this.process && !this.exited) {
      const force = setTimeout(() => this.process.kill("SIGKILL"), 5000);
      // Browser.close lets Chrome remove its own temp files; a signal leaves them behind.
      const asked = this.cdp?.send("Browser.close", {}, 2000) ?? Promise.reject(new Error("not connected"));
      await Promise.race([this.exit, asked.catch(() => this.process.kill("SIGTERM"))]);
      await this.exit;
      clearTimeout(force);
    }
    this.cdp?.close();
    // Chrome's helper processes can write to the profile briefly after the main one exits.
    fs.rmSync(this.userDataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}
