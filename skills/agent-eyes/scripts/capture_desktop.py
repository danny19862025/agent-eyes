#!/usr/bin/env python3
"""Cross-platform desktop, window, and clipboard capture for AI agents.

Captures the user's active window, a specific window by title, a screen region,
or the full screen on Linux (Wayland & X11), macOS, and Windows/WSL using
native system utilities — zero third-party Python packages required.

Outputs a JSON summary to stdout so any AI agent can inspect the saved PNG
directly with its vision capability instead of asking the user to take and
upload screenshots manually.
"""

from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import platform
import re
import shutil
import subprocess
import sys
import time
from pathlib import Path
from typing import Any


SECRET_PATTERNS: list[tuple[re.Pattern[str], str]] = [
    (re.compile(r"(?i)(authorization\s*:\s*bearer\s+)[^\s\"']+"), r"\1[REDACTED]"),
    (re.compile(r"(?i)(bearer\s+)[A-Za-z0-9\-._~+/]+=*"), r"\1[REDACTED]"),
    (re.compile(r"\b(sk-[A-Za-z0-9_-]{16,})\b"), "[REDACTED_API_KEY]"),
    (re.compile(r"\b(gh[pousr]_[A-Za-z0-9]{20,})\b"), "[REDACTED_GITHUB_TOKEN]"),
    (re.compile(r"\b(github_pat_[A-Za-z0-9_]{20,})\b"), "[REDACTED_GITHUB_TOKEN]"),
    (re.compile(r"\b(AIza[0-9A-Za-z\-_]{30,})\b"), "[REDACTED_GOOGLE_KEY]"),
    (re.compile(r"\b(AKIA[0-9A-Z]{16})\b"), "[REDACTED_AWS_KEY]"),
    (re.compile(r"\b(xox[baprs]-[0-9A-Za-z-]{10,})\b"), "[REDACTED_SLACK_TOKEN]"),
    (
        re.compile(
            r"-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----"
        ),
        "[REDACTED_PRIVATE_KEY]",
    ),
    (
        re.compile(
            r"(?i)\b(api[_-]?key|secret|token|password|passwd|pwd)\s*([:=])\s*([^\s\"'`,;]{6,})"
        ),
        r"\1\2[REDACTED]",
    ),
]


def redact_secrets(text: str) -> str:
    """Redact common API keys, bearer tokens, private keys, and passwords."""
    redacted = text
    for pattern, replacement in SECRET_PATTERNS:
        redacted = pattern.sub(replacement, redacted)
    return redacted


def is_wsl() -> bool:
    if platform.system() != "Linux":
        return False
    release = platform.release().lower()
    if "microsoft" in release or "wsl" in release:
        return True
    try:
        return "microsoft" in Path("/proc/version").read_text(errors="ignore").lower()
    except OSError:
        return False


def detect_environment() -> dict[str, Any]:
    sys_name = platform.system()
    wsl = is_wsl()
    display_server = "unknown"
    headless = False

    if sys_name == "Darwin":
        display_server = "quartz"
        # SSH session without GUI session may fail screencapture, but Quartz is standard on macOS.
        headless = False
    elif sys_name == "Windows" or wsl:
        display_server = "windows" if sys_name == "Windows" else "wsl-windows"
        headless = False
    elif sys_name == "Linux":
        wayland = os.environ.get("WAYLAND_DISPLAY")
        x11 = os.environ.get("DISPLAY")
        session_type = os.environ.get("XDG_SESSION_TYPE", "").lower()
        if wayland or session_type == "wayland":
            display_server = "wayland"
        elif x11 or session_type == "x11":
            display_server = "x11"
        else:
            display_server = "none"
            headless = True
    else:
        headless = True

    return {
        "os": sys_name,
        "wsl": wsl,
        "display_server": display_server,
        "headless": headless,
        "desktop": os.environ.get("XDG_CURRENT_DESKTOP", ""),
    }


def run_cmd(
    cmd: list[str],
    *,
    timeout: int = 15,
    capture_output: bool = True,
) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        cmd,
        text=True,
        capture_output=capture_output,
        timeout=timeout,
        check=False,
    )


def ps_executable() -> str | None:
    for candidate in ("powershell.exe", "pwsh", "powershell"):
        found = shutil.which(candidate)
        if found:
            return found
    return None


def to_windows_path(path: Path, wsl: bool) -> str:
    resolved = str(path.resolve())
    if not wsl:
        return resolved
    proc = run_cmd(["wslpath", "-w", resolved])
    if proc.returncode == 0 and proc.stdout.strip():
        return proc.stdout.strip()
    return resolved


# ---------------------------------------------------------------------------
# Window listing
# ---------------------------------------------------------------------------


def list_windows(env: dict[str, Any]) -> tuple[list[dict[str, Any]], list[str]]:
    warnings: list[str] = []
    windows: list[dict[str, Any]] = []
    ds = env["display_server"]

    if env["headless"]:
        warnings.append("No desktop display server detected (headless environment).")
        return windows, warnings

    if ds in ("windows", "wsl-windows"):
        ps = ps_executable()
        if not ps:
            warnings.append("PowerShell executable not found.")
            return windows, warnings
        script = (
            "Get-Process | Where-Object { $_.MainWindowTitle -ne '' } | "
            "Select-Object Id, ProcessName, MainWindowTitle | ConvertTo-Json -Compress"
        )
        proc = run_cmd([ps, "-NoProfile", "-Command", script])
        if proc.returncode == 0 and proc.stdout.strip():
            try:
                raw = json.loads(proc.stdout)
                if isinstance(raw, dict):
                    raw = [raw]
                for item in raw:
                    windows.append(
                        {
                            "id": str(item.get("Id", "")),
                            "app": str(item.get("ProcessName", "")),
                            "title": str(item.get("MainWindowTitle", "")),
                        }
                    )
            except json.JSONDecodeError:
                warnings.append("Failed to parse PowerShell window list.")
        else:
            warnings.append(proc.stderr.strip() or "Unable to query Windows processes.")
        return windows, warnings

    if ds == "quartz":
        jxa = (
            'const se = Application("System Events");'
            "const out = [];"
            "for (const p of se.processes.whose({backgroundOnly: false})()) {"
            "  try {"
            "    const name = p.name();"
            "    const pid = p.unixId();"
            "    for (const w of p.windows()) {"
            "      try { out.push({id: String(pid), app: name, title: String(w.name() || '')}); } catch (e) {}"
            "    }"
            "  } catch (e) {}"
            "}"
            "JSON.stringify(out);"
        )
        proc = run_cmd(["osascript", "-l", "JavaScript", "-e", jxa])
        if proc.returncode == 0 and proc.stdout.strip():
            try:
                windows = json.loads(proc.stdout.strip())
            except json.JSONDecodeError:
                warnings.append("Could not parse macOS window list.")
        else:
            warnings.append(
                "Could not list macOS windows (grant Accessibility permission to terminal if needed)."
            )
        return windows, warnings

    if ds == "wayland":
        if shutil.which("hyprctl"):
            proc = run_cmd(["hyprctl", "clients", "-j"])
            if proc.returncode == 0:
                try:
                    for c in json.loads(proc.stdout):
                        windows.append(
                            {
                                "id": str(c.get("address", "")),
                                "app": str(c.get("class", "")),
                                "title": str(c.get("title", "")),
                                "geometry": [
                                    c.get("at", [0, 0])[0],
                                    c.get("at", [0, 0])[1],
                                    c.get("size", [0, 0])[0],
                                    c.get("size", [0, 0])[1],
                                ],
                            }
                        )
                    return windows, warnings
                except Exception:
                    pass
        if shutil.which("swaymsg"):
            proc = run_cmd(["swaymsg", "-t", "get_tree"])
            if proc.returncode == 0:
                try:
                    tree = json.loads(proc.stdout)

                    def walk(node: dict[str, Any]) -> None:
                        if node.get("pid") and node.get("name"):
                            rect = node.get("rect") or {}
                            windows.append(
                                {
                                    "id": str(node.get("id", "")),
                                    "app": str(
                                        node.get("app_id")
                                        or (node.get("window_properties") or {}).get("class", "")
                                    ),
                                    "title": str(node.get("name", "")),
                                    "focused": bool(node.get("focused", False)),
                                    "geometry": [
                                        rect.get("x", 0),
                                        rect.get("y", 0),
                                        rect.get("width", 0),
                                        rect.get("height", 0),
                                    ],
                                }
                            )
                        for child in node.get("nodes", []) + node.get("floating_nodes", []):
                            walk(child)

                    walk(tree)
                    return windows, warnings
                except Exception:
                    pass
        warnings.append(
            "Wayland compositor does not expose a generic window list tool (hyprctl/swaymsg not found). "
            "Use --mode active or --mode full."
        )
        return windows, warnings

    # X11
    if shutil.which("wmctrl"):
        proc = run_cmd(["wmctrl", "-l", "-p"])
        if proc.returncode == 0:
            for line in proc.stdout.splitlines():
                parts = line.split(None, 4)
                if len(parts) >= 5:
                    windows.append(
                        {
                            "id": parts[0],
                            "pid": parts[2],
                            "title": parts[4],
                        }
                    )
            return windows, warnings

    if shutil.which("xdotool"):
        proc = run_cmd(["xdotool", "search", "--onlyvisible", "--name", "."])
        if proc.returncode == 0:
            for wid in proc.stdout.splitlines()[:60]:
                name_proc = run_cmd(["xdotool", "getwindowname", wid])
                title = name_proc.stdout.strip() if name_proc.returncode == 0 else ""
                if title:
                    windows.append({"id": wid, "title": title})
            return windows, warnings

    warnings.append("Install wmctrl or xdotool on X11 to list open windows.")
    return windows, warnings


# ---------------------------------------------------------------------------
# Clipboard capture (with secret redaction)
# ---------------------------------------------------------------------------


def read_clipboard(env: dict[str, Any]) -> tuple[str | None, str | None]:
    ds = env["display_server"]
    cmds: list[list[str]] = []
    if ds == "quartz":
        cmds = [["pbpaste"]]
    elif ds in ("windows", "wsl-windows"):
        ps = ps_executable()
        if ps:
            cmds = [[ps, "-NoProfile", "-Command", "Get-Clipboard -Raw"]]
    elif ds == "wayland":
        cmds = [["wl-paste", "--no-newline"], ["xclip", "-o", "-selection", "clipboard"]]
    elif ds == "x11":
        cmds = [["xclip", "-o", "-selection", "clipboard"], ["xsel", "--clipboard", "--output"]]

    for cmd in cmds:
        if not shutil.which(cmd[0]):
            continue
        proc = run_cmd(cmd, timeout=5)
        if proc.returncode == 0:
            return redact_secrets(proc.stdout), None
    return None, "No clipboard utility available or clipboard is empty."


# ---------------------------------------------------------------------------
# Screen / Window capture
# ---------------------------------------------------------------------------


def capture_windows(
    out_file: Path,
    mode: str,
    window_query: str | None,
    region: str | None,
    wsl: bool,
) -> tuple[bool, str, str, dict[str, Any]]:
    ps = ps_executable()
    if not ps:
        return False, "powershell", "PowerShell not found.", {}

    win_out = to_windows_path(out_file, wsl).replace("'", "''")
    safe_query = (window_query or "").replace("'", "''")

    if region:
        parts = [int(p.strip()) for p in region.split(",")]
        if len(parts) != 4:
            return False, "powershell", "--region must be x,y,w,h", {}
        rx, ry, rw, rh = parts
        ps_script = f"""
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$bmp = New-Object System.Drawing.Bitmap({rw}, {rh})
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen({rx}, {ry}, 0, 0, $bmp.Size)
$bmp.Save('{win_out}', [System.Drawing.Imaging.ImageFormat]::Png)
$g.Dispose(); $bmp.Dispose()
Write-Output '{{"mode":"region"}}'
"""
    elif mode == "full":
        ps_script = f"""
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type -TypeDefinition 'using System.Runtime.InteropServices; public class DPI {{ [DllImport("user32.dll")] public static extern bool SetProcessDPIAware(); }}'
[DPI]::SetProcessDPIAware() | Out-Null
$bounds = [System.Windows.Forms.SystemInformation]::VirtualScreen
$bmp = New-Object System.Drawing.Bitmap($bounds.Width, $bounds.Height)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($bounds.Left, $bounds.Top, 0, 0, $bmp.Size)
$bmp.Save('{win_out}', [System.Drawing.Imaging.ImageFormat]::Png)
$g.Dispose(); $bmp.Dispose()
Write-Output '{{"mode":"full"}}'
"""
    else:
        ps_script = f"""
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
using System.Text;
public class Win32Cap {{
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int count);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [StructLayout(LayoutKind.Sequential)] public struct RECT {{ public int Left; public int Top; public int Right; public int Bottom; }}
}}
"@
[Win32Cap]::SetProcessDPIAware() | Out-Null
$hwnd = [IntPtr]::Zero
$query = '{safe_query}'
if ($query -ne '') {{
  $match = Get-Process | Where-Object {{ $_.MainWindowTitle -like "*$query*" -and $_.MainWindowHandle -ne 0 }} | Select-Object -First 1
  if ($match) {{
    $hwnd = $match.MainWindowHandle
    [Win32Cap]::SetForegroundWindow($hwnd) | Out-Null
    Start-Sleep -Milliseconds 250
  }} else {{
    Write-Error "No window matching '$query'"
    exit 2
  }}
}} else {{
  $hwnd = [Win32Cap]::GetForegroundWindow()
}}
$rect = New-Object Win32Cap+RECT
[Win32Cap]::GetWindowRect($hwnd, [ref]$rect) | Out-Null
$w = [Math]::Max(1, $rect.Right - $rect.Left)
$h = [Math]::Max(1, $rect.Bottom - $rect.Top)
$sb = New-Object System.Text.StringBuilder 512
[Win32Cap]::GetWindowText($hwnd, $sb, 512) | Out-Null
$bmp = New-Object System.Drawing.Bitmap($w, $h)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($rect.Left, $rect.Top, 0, 0, $bmp.Size)
$bmp.Save('{win_out}', [System.Drawing.Imaging.ImageFormat]::Png)
$g.Dispose(); $bmp.Dispose()
@{{ title = $sb.ToString(); width = $w; height = $h }} | ConvertTo-Json -Compress
"""
    proc = run_cmd([ps, "-NoProfile", "-Command", ps_script], timeout=20)
    if proc.returncode != 0 or not out_file.exists():
        return False, "powershell", proc.stderr.strip() or proc.stdout.strip() or "Capture failed.", {}
    meta: dict[str, Any] = {}
    try:
        meta = json.loads(proc.stdout.strip().splitlines()[-1])
    except Exception:
        pass
    return True, "powershell-gdi", "", meta


def capture_macos(
    out_file: Path, mode: str, window_query: str | None, region: str | None
) -> tuple[bool, str, str, dict[str, Any]]:
    if not shutil.which("screencapture"):
        return False, "screencapture", "macOS screencapture binary not found.", {}

    if region:
        proc = run_cmd(["screencapture", "-x", "-R", region, str(out_file)])
        if proc.returncode == 0 and out_file.exists():
            return True, "screencapture", "", {"region": region}
        return False, "screencapture", proc.stderr.strip() or "Region capture failed.", {}

    if mode == "full":
        proc = run_cmd(["screencapture", "-x", str(out_file)])
        if proc.returncode == 0 and out_file.exists():
            return True, "screencapture", "", {}
        return False, "screencapture", proc.stderr.strip() or "Full capture failed.", {}

    # Active or named window: resolve CGWindowID via Swift one-liner if available, else fallback to full.
    target_query = (window_query or "").lower()
    if shutil.which("swift"):
        swift_code = (
            "import CoreGraphics, Foundation\n"
            "let opts: CGWindowListOption = [.optionOnScreenOnly, .excludeDesktopElements]\n"
            "let list = (CGWindowListCopyWindowInfo(opts, kCGNullWindowID) as? [[String: Any]]) ?? []\n"
            'let q = ProcessInfo.processInfo.environment["AGENT_EYES_QUERY"] ?? ""\n'
            "for w in list {\n"
            '  let layer = (w[kCGWindowLayer as String] as? Int) ?? 99\n'
            "  if layer != 0 { continue }\n"
            '  let owner = (w[kCGWindowOwnerName as String] as? String) ?? ""\n'
            '  let name = (w[kCGWindowName as String] as? String) ?? ""\n'
            '  let id = (w[kCGWindowNumber as String] as? Int) ?? 0\n'
            '  if id == 0 { continue }\n'
            '  if q.isEmpty || owner.lowercased().contains(q) || name.lowercased().contains(q) {\n'
            '    print("\\(id)\\t\\(owner)\\t\\(name)")\n'
            "    break\n"
            "  }\n"
            "}\n"
        )
        env = dict(os.environ)
        env["AGENT_EYES_QUERY"] = target_query
        probe = subprocess.run(
            ["swift", "-e", swift_code],
            text=True,
            capture_output=True,
            timeout=15,
            env=env,
            check=False,
        )
        if probe.returncode == 0 and probe.stdout.strip():
            wid, owner, title = (probe.stdout.strip().split("\t") + ["", ""])[:3]
            cap = run_cmd(["screencapture", "-x", "-o", "-l", wid, str(out_file)])
            if cap.returncode == 0 and out_file.exists():
                return True, "screencapture-window", "", {"window_id": wid, "app": owner, "title": title}

    # Graceful fallback to full screen if window lookup unavailable
    proc = run_cmd(["screencapture", "-x", str(out_file)])
    if proc.returncode == 0 and out_file.exists():
        return (
            True,
            "screencapture-fallback-full",
            "Window ID lookup unavailable; captured full screen instead.",
            {},
        )
    return (
        False,
        "screencapture",
        proc.stderr.strip()
        or "screencapture failed (check System Settings -> Privacy & Security -> Screen Recording).",
        {},
    )


def capture_linux_wayland(
    out_file: Path, mode: str, window_query: str | None, region: str | None
) -> tuple[bool, str, str, dict[str, Any]]:
    meta: dict[str, Any] = {}

    if region and shutil.which("grim"):
        x, y, w, h = [p.strip() for p in region.split(",")]
        proc = run_cmd(["grim", "-g", f"{x},{y} {w}x{h}", str(out_file)])
        if proc.returncode == 0 and out_file.exists():
            return True, "grim-region", "", {"region": region}

    if mode in ("active", "window") and shutil.which("grim"):
        geom = None
        if mode == "active" and shutil.which("hyprctl"):
            p = run_cmd(["hyprctl", "activewindow", "-j"])
            if p.returncode == 0:
                try:
                    data = json.loads(p.stdout)
                    at = data.get("at") or [0, 0]
                    sz = data.get("size") or [0, 0]
                    if sz[0] > 0 and sz[1] > 0:
                        geom = f"{at[0]},{at[1]} {sz[0]}x{sz[1]}"
                        meta = {"app": data.get("class", ""), "title": data.get("title", "")}
                except Exception:
                    pass
        elif mode == "window" and window_query and shutil.which("hyprctl"):
            p = run_cmd(["hyprctl", "clients", "-j"])
            if p.returncode == 0:
                try:
                    q = window_query.lower()
                    for c in json.loads(p.stdout):
                        if q in str(c.get("title", "")).lower() or q in str(c.get("class", "")).lower():
                            at = c.get("at") or [0, 0]
                            sz = c.get("size") or [0, 0]
                            if sz[0] > 0 and sz[1] > 0:
                                geom = f"{at[0]},{at[1]} {sz[0]}x{sz[1]}"
                                meta = {"app": c.get("class", ""), "title": c.get("title", "")}
                                break
                except Exception:
                    pass
        elif shutil.which("swaymsg"):
            p = run_cmd(["swaymsg", "-t", "get_tree"])
            if p.returncode == 0:
                try:
                    q = (window_query or "").lower()
                    found: dict[str, Any] | None = None

                    def walk(node: dict[str, Any]) -> None:
                        nonlocal found
                        if found is not None:
                            return
                        if mode == "active" and node.get("focused"):
                            found = node
                            return
                        if mode == "window" and q:
                            title = str(node.get("name", "")).lower()
                            app = str(node.get("app_id", "")).lower()
                            if q in title or q in app:
                                found = node
                                return
                        for ch in node.get("nodes", []) + node.get("floating_nodes", []):
                            walk(ch)

                    walk(json.loads(p.stdout))
                    if found and found.get("rect"):
                        r = found["rect"]
                        geom = f"{r['x']},{r['y']} {r['width']}x{r['height']}"
                        meta = {"app": found.get("app_id", ""), "title": found.get("name", "")}
                except Exception:
                    pass

        if geom:
            proc = run_cmd(["grim", "-g", geom, str(out_file)])
            if proc.returncode == 0 and out_file.exists():
                return True, "grim-window", "", meta

    if mode == "active":
        if shutil.which("spectacle"):
            proc = run_cmd(["spectacle", "-a", "-b", "-n", "-o", str(out_file)])
            if proc.returncode == 0 and out_file.exists():
                return True, "spectacle-active", "", meta
        if shutil.which("gnome-screenshot"):
            proc = run_cmd(["gnome-screenshot", "-w", "-f", str(out_file)])
            if proc.returncode == 0 and out_file.exists():
                return True, "gnome-screenshot-active", "", meta

    # Full screen or fallback
    for name, cmd in (
        ("grim", ["grim", str(out_file)]),
        ("spectacle", ["spectacle", "-f", "-b", "-n", "-o", str(out_file)]),
        ("gnome-screenshot", ["gnome-screenshot", "-f", str(out_file)]),
    ):
        if shutil.which(cmd[0]):
            proc = run_cmd(cmd)
            if proc.returncode == 0 and out_file.exists():
                note = "" if mode == "full" else "Active window geometry unavailable; captured full screen."
                return True, name, note, meta

    return (
        False,
        "none",
        "No Wayland screenshot tool found. Install grim (wlroots/Hyprland/Sway), spectacle (KDE), or gnome-screenshot (GNOME).",
        {},
    )


def capture_linux_x11(
    out_file: Path, mode: str, window_query: str | None, region: str | None
) -> tuple[bool, str, str, dict[str, Any]]:
    meta: dict[str, Any] = {}

    if region:
        x, y, w, h = [p.strip() for p in region.split(",")]
        if shutil.which("maim"):
            proc = run_cmd(["maim", "-g", f"{w}x{h}+{x}+{y}", str(out_file)])
            if proc.returncode == 0 and out_file.exists():
                return True, "maim-region", "", {"region": region}
        if shutil.which("import"):
            proc = run_cmd(["import", "-window", "root", "-crop", f"{w}x{h}+{x}+{y}", str(out_file)])
            if proc.returncode == 0 and out_file.exists():
                return True, "imagemagick-region", "", {"region": region}

    target_wid: str | None = None
    if mode == "window" and window_query and shutil.which("xdotool"):
        p = run_cmd(["xdotool", "search", "--onlyvisible", "--name", window_query])
        if p.returncode == 0 and p.stdout.strip():
            target_wid = p.stdout.strip().splitlines()[0]
    elif mode == "active" and shutil.which("xdotool"):
        p = run_cmd(["xdotool", "getactivewindow"])
        if p.returncode == 0 and p.stdout.strip():
            target_wid = p.stdout.strip()

    if target_wid:
        if shutil.which("xdotool"):
            title_p = run_cmd(["xdotool", "getwindowname", target_wid])
            if title_p.returncode == 0:
                meta = {"window_id": target_wid, "title": title_p.stdout.strip()}
        if shutil.which("maim"):
            proc = run_cmd(["maim", "-i", target_wid, str(out_file)])
            if proc.returncode == 0 and out_file.exists():
                return True, "maim-window", "", meta
        if shutil.which("import"):
            proc = run_cmd(["import", "-window", target_wid, str(out_file)])
            if proc.returncode == 0 and out_file.exists():
                return True, "imagemagick-window", "", meta

    if mode == "active":
        for name, cmd in (
            ("scrot-active", ["scrot", "-u", str(out_file)]),
            ("gnome-screenshot-active", ["gnome-screenshot", "-w", "-f", str(out_file)]),
            ("xfce4-screenshooter-active", ["xfce4-screenshooter", "-w", "-s", str(out_file)]),
        ):
            if shutil.which(cmd[0]):
                proc = run_cmd(cmd)
                if proc.returncode == 0 and out_file.exists():
                    return True, name, "", meta

    for name, cmd in (
        ("maim", ["maim", str(out_file)]),
        ("scrot", ["scrot", str(out_file)]),
        ("imagemagick", ["import", "-window", "root", str(out_file)]),
        ("gnome-screenshot", ["gnome-screenshot", "-f", str(out_file)]),
        ("xfce4-screenshooter", ["xfce4-screenshooter", "-f", "-s", str(out_file)]),
    ):
        if shutil.which(cmd[0]):
            proc = run_cmd(cmd)
            if proc.returncode == 0 and out_file.exists():
                note = "" if mode == "full" else "Window capture unavailable; captured full screen."
                return True, name, note, meta

    return (
        False,
        "none",
        "No X11 screenshot tool found. Install maim + xdotool (recommended), scrot, or imagemagick.",
        {},
    )


def doctor(env: dict[str, Any]) -> dict[str, Any]:
    tools = [
        "grim",
        "hyprctl",
        "swaymsg",
        "spectacle",
        "gnome-screenshot",
        "maim",
        "scrot",
        "import",
        "xdotool",
        "wmctrl",
        "wl-paste",
        "xclip",
        "xsel",
        "screencapture",
        "osascript",
        "pbpaste",
        "swift",
        "powershell.exe",
        "pwsh",
    ]
    available = {t: shutil.which(t) is not None for t in tools if shutil.which(t) is not None}
    recommendation = ""
    if env["headless"]:
        recommendation = (
            "Headless environment detected (no DISPLAY/WAYLAND_DISPLAY). "
            "Use inspect_web.mjs for web apps or collect_context.py for logs/ports/git."
        )
    elif env["display_server"] == "wayland" and not any(
        k in available for k in ("grim", "spectacle", "gnome-screenshot")
    ):
        recommendation = "Install grim (and wl-clipboard for --clipboard): sudo apt install grim wl-clipboard"
    elif env["display_server"] == "x11" and not any(
        k in available for k in ("maim", "scrot", "import", "gnome-screenshot")
    ):
        recommendation = "Install maim + xdotool + xclip: sudo apt install maim xdotool xclip"
    return {
        "status": "ok",
        "environment": env,
        "available_tools": sorted(available.keys()),
        "recommendation": recommendation or "Ready for desktop capture.",
    }


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Capture active window, specific window, full screen, or clipboard for AI inspection."
    )
    parser.add_argument(
        "--mode",
        choices=("active", "window", "full"),
        default="active",
        help="Capture mode (default: active window for privacy and focus).",
    )
    parser.add_argument("--window", help="Case-insensitive window title/app substring (with --mode window).")
    parser.add_argument("--region", help="Screen region as x,y,w,h.")
    parser.add_argument("--delay", type=float, default=0.0, help="Wait N seconds before capturing.")
    parser.add_argument("--clipboard", action="store_true", help="Also capture redacted plain-text clipboard.")
    parser.add_argument("--list-windows", action="store_true", help="List visible open windows as JSON.")
    parser.add_argument("--doctor", action="store_true", help="Check OS, display server, and installed tools.")
    parser.add_argument(
        "--out-dir",
        default="",
        help="Output directory (defaults to .agent-eyes/desktop-<timestamp>).",
    )
    args = parser.parse_args()

    env = detect_environment()

    if args.doctor:
        print(json.dumps(doctor(env), indent=2))
        return 0

    if args.list_windows:
        windows, warnings = list_windows(env)
        print(
            json.dumps(
                {
                    "status": "ok" if not env["headless"] else "headless",
                    "environment": env,
                    "windows": windows,
                    "warnings": warnings,
                },
                indent=2,
            )
        )
        return 0 if not env["headless"] else 2

    if args.mode == "window" and not args.window:
        print(json.dumps({"status": "error", "error": "--window <title> is required with --mode window"}))
        return 1

    if env["headless"]:
        print(
            json.dumps(
                {
                    "status": "headless",
                    "environment": env,
                    "error": (
                        "No local desktop display server detected (DISPLAY and WAYLAND_DISPLAY are unset). "
                        "Desktop capture only works on a machine with an active desktop session. "
                        "For web apps in a headless/remote environment, run scripts/inspect_web.mjs instead."
                    ),
                },
                indent=2,
            )
        )
        return 2

    if args.delay > 0:
        time.sleep(args.delay)

    stamp = dt.datetime.now(dt.timezone.utc).strftime("%Y%m%d-%H%M%S")
    out_dir = Path(args.out_dir) if args.out_dir else Path(".agent-eyes") / f"desktop-{stamp}"
    out_dir.mkdir(parents=True, exist_ok=True)
    out_file = out_dir / "capture.png"

    ds = env["display_server"]
    if ds in ("windows", "wsl-windows"):
        ok, backend, note, meta = capture_windows(out_file, args.mode, args.window, args.region, env["wsl"])
    elif ds == "quartz":
        ok, backend, note, meta = capture_macos(out_file, args.mode, args.window, args.region)
    elif ds == "wayland":
        ok, backend, note, meta = capture_linux_wayland(out_file, args.mode, args.window, args.region)
    elif ds == "x11":
        ok, backend, note, meta = capture_linux_x11(out_file, args.mode, args.window, args.region)
    else:
        ok, backend, note, meta = False, "none", f"Unsupported display server: {ds}", {}

    warnings: list[str] = []
    if note and ok:
        warnings.append(note)

    clipboard_path: str | None = None
    clipboard_preview: str | None = None
    if args.clipboard:
        clip_text, clip_warn = read_clipboard(env)
        if clip_text is not None:
            clip_file = out_dir / "clipboard.txt"
            clip_file.write_text(clip_text, encoding="utf-8")
            clipboard_path = str(clip_file.resolve())
            clipboard_preview = clip_text[:600]
        elif clip_warn:
            warnings.append(clip_warn)

    result: dict[str, Any] = {
        "status": "ok" if ok else "error",
        "timestamp_utc": stamp,
        "environment": env,
        "mode": args.mode,
        "backend": backend,
        "screenshot_path": str(out_file.resolve()) if ok and out_file.exists() else None,
        "window": meta,
        "clipboard_path": clipboard_path,
        "clipboard_preview": clipboard_preview,
        "warnings": warnings,
    }
    if not ok:
        result["error"] = note

    (out_dir / "meta.json").write_text(json.dumps(result, indent=2), encoding="utf-8")
    print(json.dumps(result, indent=2))
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
