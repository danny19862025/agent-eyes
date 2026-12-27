#!/usr/bin/env python3
"""Collect non-visual runtime context so the AI agent knows where to look.

Discovers running local dev servers/ports, recent git changes, project stack,
and optional redacted log tails — zero third-party packages required.
"""

from __future__ import annotations

import argparse
import json
import os
import platform
import re
import shutil
import subprocess
import sys
from pathlib import Path
from typing import Any


COMMON_DEV_PORTS = {
    3000, 3001, 3002, 3030, 4000, 4173, 4200, 4321,
    5000, 5173, 5174, 5500, 6006, 7000, 8000, 8008,
    8080, 8081, 8888, 9000, 9090,
}

SECRET_PATTERNS: list[tuple[re.Pattern[str], str]] = [
    (re.compile(r"(?i)(authorization\s*:\s*bearer\s+)[^\s\"']+"), r"\1[REDACTED]"),
    (re.compile(r"\b(sk-[A-Za-z0-9_-]{16,})\b"), "[REDACTED_API_KEY]"),
    (re.compile(r"\b(gh[pousr]_[A-Za-z0-9]{20,})\b"), "[REDACTED_GITHUB_TOKEN]"),
    (re.compile(r"\b(AIza[0-9A-Za-z\-_]{30,})\b"), "[REDACTED_GOOGLE_KEY]"),
    (re.compile(r"\b(AKIA[0-9A-Z]{16})\b"), "[REDACTED_AWS_KEY]"),
    (
        re.compile(
            r"(?i)\b(api[_-]?key|secret|token|password|passwd|pwd)\s*([:=])\s*([^\s\"'`,;]{6,})"
        ),
        r"\1\2[REDACTED]",
    ),
]


def redact(text: str) -> str:
    for pat, repl in SECRET_PATTERNS:
        text = pat.sub(repl, text)
    return text


def run_cmd(cmd: list[str], cwd: Path | None = None, timeout: int = 8) -> tuple[int, str]:
    try:
        proc = subprocess.run(
            cmd,
            cwd=str(cwd) if cwd else None,
            text=True,
            capture_output=True,
            timeout=timeout,
            check=False,
        )
        return proc.returncode, proc.stdout
    except Exception:
        return 1, ""


def detect_listening_ports() -> list[dict[str, Any]]:
    """Find locally listening TCP ports (best-effort across Linux, macOS, Windows)."""
    ports: dict[int, dict[str, Any]] = {}
    sys_name = platform.system()

    if sys_name == "Linux" and shutil.which("ss"):
        rc, out = run_cmd(["ss", "-tlnp"])
        if rc == 0:
            for line in out.splitlines()[1:]:
                cols = line.split()
                if len(cols) < 4:
                    continue
                local_addr = cols[3]
                m = re.search(r":(\d+)$", local_addr)
                if not m:
                    continue
                port = int(m.group(1))
                proc_match = re.search(r'"([^"]+)"', line)
                process = proc_match.group(1) if proc_match else ""
                ports[port] = {
                    "port": port,
                    "address": local_addr,
                    "process": process,
                    "url": f"http://localhost:{port}",
                    "likely_dev_server": port in COMMON_DEV_PORTS or process in {"node", "vite", "next-server", "python3", "python", "uvicorn", "gunicorn", "ruby", "go", "cargo", "php"},
                }
    elif shutil.which("lsof"):
        rc, out = run_cmd(["lsof", "-nP", "-iTCP", "-sTCP:LISTEN"])
        if rc == 0:
            for line in out.splitlines()[1:]:
                cols = line.split()
                if len(cols) < 9:
                    continue
                process = cols[0]
                addr = cols[8]
                m = re.search(r":(\d+)$", addr)
                if not m:
                    continue
                port = int(m.group(1))
                ports[port] = {
                    "port": port,
                    "address": addr,
                    "process": process,
                    "url": f"http://localhost:{port}",
                    "likely_dev_server": port in COMMON_DEV_PORTS,
                }
    elif sys_name == "Windows" and shutil.which("netstat"):
        rc, out = run_cmd(["netstat", "-ano", "-p", "TCP"])
        if rc == 0:
            for line in out.splitlines():
                if "LISTENING" not in line:
                    continue
                cols = line.split()
                if len(cols) < 5:
                    continue
                m = re.search(r":(\d+)$", cols[1])
                if not m:
                    continue
                port = int(m.group(1))
                ports[port] = {
                    "port": port,
                    "address": cols[1],
                    "pid": cols[4],
                    "url": f"http://localhost:{port}",
                    "likely_dev_server": port in COMMON_DEV_PORTS,
                }

    ranked = sorted(
        ports.values(),
        key=lambda item: (not item["likely_dev_server"], item["port"]),
    )
    return ranked[:25]


def detect_git_context(cwd: Path) -> dict[str, Any]:
    rc, top = run_cmd(["git", "rev-parse", "--show-toplevel"], cwd=cwd)
    if rc != 0:
        return {"is_git_repo": False}

    _, branch = run_cmd(["git", "rev-parse", "--abbrev-ref", "HEAD"], cwd=cwd)
    _, status = run_cmd(["git", "status", "--short"], cwd=cwd)
    _, diff_stat = run_cmd(["git", "diff", "--stat"], cwd=cwd)
    _, recent = run_cmd(["git", "log", "-n", "5", "--oneline"], cwd=cwd)

    return {
        "is_git_repo": True,
        "root": top.strip(),
        "branch": branch.strip(),
        "modified_files": [line for line in status.splitlines() if line.strip()][:40],
        "diff_stat": diff_stat.strip(),
        "recent_commits": [line for line in recent.splitlines() if line.strip()],
    }


def detect_project_stack(cwd: Path) -> dict[str, Any]:
    markers = [
        "package.json",
        "pyproject.toml",
        "requirements.txt",
        "Cargo.toml",
        "go.mod",
        "Makefile",
        "docker-compose.yml",
        "compose.yaml",
        "index.html",
    ]
    found = [m for m in markers if (cwd / m).exists()]
    npm_scripts: dict[str, str] = {}
    pkg_path = cwd / "package.json"
    if pkg_path.exists():
        try:
            pkg = json.loads(pkg_path.read_text(encoding="utf-8"))
            if isinstance(pkg.get("scripts"), dict):
                npm_scripts = {str(k): str(v) for k, v in pkg["scripts"].items()}
        except Exception:
            pass
    return {"markers": found, "npm_scripts": npm_scripts}


def tail_log(log_path: Path, lines: int) -> dict[str, Any]:
    if not log_path.exists():
        return {"path": str(log_path), "error": "File not found"}
    try:
        raw_lines = log_path.read_text(encoding="utf-8", errors="replace").splitlines()
        tail = [redact(line) for line in raw_lines[-lines:]]
        error_lines = [
            line
            for line in tail
            if re.search(r"(?i)\b(error|exception|traceback|fatal|failed|panic|uncaught|refused)\b", line)
        ][-30:]
        return {
            "path": str(log_path.resolve()),
            "total_lines": len(raw_lines),
            "tail": tail,
            "highlighted_errors": error_lines,
        }
    except OSError as exc:
        return {"path": str(log_path), "error": str(exc)}


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Collect running dev server ports, git changes, project stack, and redacted log tails."
    )
    parser.add_argument("--cwd", default=".", help="Project directory to inspect (default: current directory).")
    parser.add_argument("--log", action="append", default=[], help="Log file path to tail (repeatable).")
    parser.add_argument("--log-lines", type=int, default=80, help="Lines to read from end of each log file.")
    args = parser.parse_args()

    cwd = Path(args.cwd).resolve()
    payload: dict[str, Any] = {
        "cwd": str(cwd),
        "os": platform.system(),
        "display_available": bool(
            platform.system() in ("Darwin", "Windows")
            or os.environ.get("DISPLAY")
            or os.environ.get("WAYLAND_DISPLAY")
        ),
        "listening_ports": detect_listening_ports(),
        "git": detect_git_context(cwd),
        "project": detect_project_stack(cwd),
        "logs": [tail_log(Path(p), args.log_lines) for p in args.log],
    }

    print(json.dumps(payload, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
