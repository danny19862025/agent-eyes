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

from redaction import redact_secrets


NOT_WIDENED = "Nothing was captured. Use --mode full if capturing the whole screen is acceptable."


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
    env: dict[str, str] | None = None,
) -> subprocess.CompletedProcess[str]:
    try:
        return subprocess.run(
            cmd,
            text=True,
            errors="replace",
            capture_output=True,
            timeout=timeout,
            env=env,
            check=False,
        )
    except subprocess.TimeoutExpired:
        return subprocess.CompletedProcess(cmd, 124, "", f"{cmd[0]} timed out after {timeout}s")
    except OSError as exc:
        return subprocess.CompletedProcess(cmd, 127, "", str(exc))


def first_successful_capture(
    candidates: list[tuple[str, list[str]]], out_file: Path
) -> tuple[str | None, str]:
    """Run installed tools in order; return the backend that worked, or the collected errors."""
    errors: list[str] = []
    for backend, cmd in candidates:
        if not shutil.which(cmd[0]):
            continue
        proc = run_cmd(cmd)
        if proc.returncode == 0 and out_file.exists():
            return backend, ""
        out_file.unlink(missing_ok=True)
        errors.append(f"{backend}: {proc.stderr.strip() or 'capture failed'}")
    return None, "; ".join(errors)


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


def hyprland_windows() -> list[dict[str, Any]] | None:
    """Windows known to Hyprland, or None when it is not the running compositor."""
    if not shutil.which("hyprctl"):
        return None
    clients = run_cmd(["hyprctl", "clients", "-j"])
    if clients.returncode != 0:
        return None
    active = run_cmd(["hyprctl", "activewindow", "-j"])
    try:
        active_id = json.loads(active.stdout).get("address") if active.returncode == 0 else None
        return [
            {
                "id": str(c.get("address", "")),
                "app": str(c.get("class", "")),
                "title": str(c.get("title", "")),
                "focused": active_id is not None and c.get("address") == active_id,
                "geometry": [*c.get("at", [0, 0]), *c.get("size", [0, 0])],
            }
            for c in json.loads(clients.stdout)
        ]
    except json.JSONDecodeError:
        return None


def sway_windows() -> list[dict[str, Any]] | None:
    """Windows known to Sway, or None when it is not the running compositor."""
    if not shutil.which("swaymsg"):
        return None
    proc = run_cmd(["swaymsg", "-t", "get_tree"])
    if proc.returncode != 0:
        return None
    try:
        pending = [json.loads(proc.stdout)]
    except json.JSONDecodeError:
        return None
    windows: list[dict[str, Any]] = []
    while pending:
        node = pending.pop()
        # Only real windows have a pid; workspaces and containers can share an app's name.
        if node.get("pid") and node.get("name"):
            rect = node.get("rect") or {}
            app = node.get("app_id") or (node.get("window_properties") or {}).get("class", "")
            windows.append(
                {
                    "id": str(node.get("id", "")),
                    "app": str(app),
                    "title": str(node["name"]),
                    "focused": bool(node.get("focused", False)),
                    "geometry": [rect.get(k, 0) for k in ("x", "y", "width", "height")],
                }
            )
        pending.extend(reversed(node.get("nodes", []) + node.get("floating_nodes", [])))
    return windows


def wayland_windows() -> list[dict[str, Any]] | None:
    windows = hyprland_windows()
    return windows if windows is not None else sway_windows()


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
        found = wayland_windows()
        if found is not None:
            return found, warnings
        warnings.append(
            "Wayland compositor does not expose a generic window list tool (needs Hyprland or Sway). "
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
        cmds = [["wl-paste", "--no-newline", "--type", "text"], ["xclip", "-o", "-selection", "clipboard"]]
    elif ds == "x11":
        cmds = [["xclip", "-o", "-selection", "clipboard"], ["xsel", "--clipboard", "--output"]]

    for cmd in cmds:
        if not shutil.which(cmd[0]):
            continue
        proc = run_cmd(cmd, timeout=5)
        # An image or other binary clipboard decodes to NULs or replacement characters.
        if proc.returncode == 0 and proc.stdout and not re.search("[\0\ufffd]", proc.stdout):
            return redact_secrets(proc.stdout), None
    return None, "Clipboard has no readable text, or no clipboard utility is available."


def capture_windows(
    out_file: Path,
    mode: str,
    window_query: str | None,
    region: list[int] | None,
    wsl: bool,
) -> tuple[bool, str, str, dict[str, Any]]:
    ps = ps_executable()
    if not ps:
        return False, "powershell", "PowerShell not found.", {}

    win_out = to_windows_path(out_file, wsl).replace("'", "''")
    safe_query = (window_query or "").replace("'", "''")

    if region:
        rx, ry, rw, rh = region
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
    out_file: Path, mode: str, window_query: str | None, region: list[int] | None
) -> tuple[bool, str, str, dict[str, Any]]:
    if not shutil.which("screencapture"):
        return False, "screencapture", "macOS screencapture binary not found.", {}

    if region:
        proc = run_cmd(["screencapture", "-x", "-R", ",".join(map(str, region)), str(out_file)])
        if proc.returncode == 0 and out_file.exists():
            return True, "screencapture", "", {"region": region}
        return False, "screencapture", proc.stderr.strip() or "Region capture failed.", {}

    if mode == "full":
        proc = run_cmd(["screencapture", "-x", str(out_file)])
        if proc.returncode == 0 and out_file.exists():
            return True, "screencapture", "", {}
        return False, "screencapture", proc.stderr.strip() or "Full capture failed.", {}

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
        probe = run_cmd(
            ["swift", "-e", swift_code], env={**os.environ, "AGENT_EYES_QUERY": target_query}
        )
        if probe.returncode == 0 and probe.stdout.strip():
            wid, owner, title = (probe.stdout.strip().split("\t") + ["", ""])[:3]
            cap = run_cmd(["screencapture", "-x", "-o", "-l", wid, str(out_file)])
            if cap.returncode == 0 and out_file.exists():
                return True, "screencapture-window", "", {"window_id": wid, "app": owner, "title": title}

    target = f"a window matching '{window_query}'" if window_query else "the active window"
    return (
        False,
        "screencapture",
        f"Could not capture {target} (needs `swift` from the Xcode command line tools and "
        f"Screen Recording permission). {NOT_WIDENED}",
        {},
    )


def capture_linux_wayland(
    out_file: Path, mode: str, window_query: str | None, region: list[int] | None
) -> tuple[bool, str, str, dict[str, Any]]:
    out = str(out_file)
    meta: dict[str, Any] = {}

    if region:
        x, y, w, h = region
        candidates = [("grim-region", ["grim", "-g", f"{x},{y} {w}x{h}", out])]
        meta = {"region": region}
        failure = f"Region capture failed (needs grim). {NOT_WIDENED}"
    elif mode == "full":
        candidates = [
            ("grim", ["grim", out]),
            ("spectacle", ["spectacle", "-f", "-b", "-n", "-o", out]),
            ("gnome-screenshot", ["gnome-screenshot", "-f", out]),
        ]
        failure = (
            "No working Wayland screenshot tool. Install grim (wlroots/Hyprland/Sway), "
            "spectacle (KDE), or gnome-screenshot (GNOME)."
        )
    else:
        candidates = []
        window = find_window(wayland_windows() or [], window_query if mode == "window" else None)
        if window:
            x, y, w, h = window["geometry"]
            candidates.append(("grim-window", ["grim", "-g", f"{x},{y} {w}x{h}", out]))
            meta = {"app": window["app"], "title": window["title"]}
        if mode == "active":
            candidates += [
                ("spectacle-active", ["spectacle", "-a", "-b", "-n", "-o", out]),
                ("gnome-screenshot-active", ["gnome-screenshot", "-w", "-f", out]),
            ]
            failure = f"Could not capture the active window. {NOT_WIDENED}"
        else:
            failure = (
                f"No window matching '{window_query}' could be captured "
                f"(named windows need Hyprland or Sway, plus grim). {NOT_WIDENED}"
            )

    backend, errors = first_successful_capture(candidates, out_file)
    if backend:
        return True, backend, "", meta
    return False, "none", f"{failure} {errors}".strip(), {}


def find_window(windows: list[dict[str, Any]], query: str | None) -> dict[str, Any] | None:
    """First on-screen window whose title or app contains query, or the focused one without a query."""
    for window in windows:
        _, _, width, height = window["geometry"]
        if width <= 0 or height <= 0:
            continue
        if query is None:
            matches = window["focused"]
        else:
            matches = query.lower() in f"{window['title']}\n{window['app']}".lower()
        if matches:
            return window
    return None


def find_x11_window(mode: str, window_query: str | None) -> str | None:
    if not shutil.which("xdotool"):
        return None
    if mode == "active":
        searches = [["xdotool", "getactivewindow"]]
    else:
        pattern = re.escape(window_query or "")
        searches = [
            ["xdotool", "search", "--onlyvisible", field, pattern] for field in ("--name", "--class")
        ]
    for cmd in searches:
        proc = run_cmd(cmd)
        if proc.returncode == 0 and proc.stdout.strip():
            return proc.stdout.split()[0]
    return None


def capture_linux_x11(
    out_file: Path, mode: str, window_query: str | None, region: list[int] | None
) -> tuple[bool, str, str, dict[str, Any]]:
    out = str(out_file)
    meta: dict[str, Any] = {}

    if region:
        x, y, w, h = region
        geometry = f"{w}x{h}{x:+d}{y:+d}"
        candidates = [
            ("maim-region", ["maim", "-g", geometry, out]),
            ("imagemagick-region", ["import", "-window", "root", "-crop", geometry, out]),
        ]
        meta = {"region": region}
        failure = f"Region capture failed (needs maim or ImageMagick). {NOT_WIDENED}"
    elif mode == "full":
        candidates = [
            ("maim", ["maim", out]),
            ("scrot", ["scrot", out]),
            ("imagemagick", ["import", "-window", "root", out]),
            ("gnome-screenshot", ["gnome-screenshot", "-f", out]),
            ("xfce4-screenshooter", ["xfce4-screenshooter", "-f", "-s", out]),
        ]
        failure = (
            "No working X11 screenshot tool. Install maim + xdotool (recommended), scrot, or imagemagick."
        )
    else:
        candidates = []
        wid = find_x11_window(mode, window_query)
        if wid:
            title = run_cmd(["xdotool", "getwindowname", wid]).stdout.strip()
            meta = {"window_id": wid, "title": title}
            candidates += [
                ("maim-window", ["maim", "-i", wid, out]),
                ("imagemagick-window", ["import", "-window", wid, out]),
            ]
        if mode == "active":
            candidates += [
                ("scrot-active", ["scrot", "-u", out]),
                ("gnome-screenshot-active", ["gnome-screenshot", "-w", "-f", out]),
                ("xfce4-screenshooter-active", ["xfce4-screenshooter", "-w", "-s", out]),
            ]
            failure = f"Could not capture the active window (install maim + xdotool). {NOT_WIDENED}"
        else:
            failure = (
                f"No window matching '{window_query}' could be captured "
                f"(needs xdotool, plus maim or ImageMagick). {NOT_WIDENED}"
            )

    backend, errors = first_successful_capture(candidates, out_file)
    if backend:
        return True, backend, "", meta
    return False, "none", f"{failure} {errors}".strip(), {}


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


def parse_region(value: str) -> list[int] | None:
    """Parse "x,y,w,h"; x and y may be negative on multi-monitor desktops."""
    if not re.fullmatch(r"\s*-?\d+\s*,\s*-?\d+\s*,\s*\d+\s*,\s*\d+\s*", value):
        return None
    region = [int(part) for part in value.split(",")]
    return region if region[2] > 0 and region[3] > 0 else None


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

    region = parse_region(args.region) if args.region is not None else None
    if args.region is not None and region is None:
        error = "--region must be x,y,w,h in whole pixels, with a width and height above 0"
        print(json.dumps({"status": "error", "error": error}))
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
    for stale in ("capture.png", "clipboard.txt", "meta.json"):
        (out_dir / stale).unlink(missing_ok=True)

    ds = env["display_server"]
    if ds in ("windows", "wsl-windows"):
        ok, backend, note, meta = capture_windows(out_file, args.mode, args.window, region, env["wsl"])
    elif ds == "quartz":
        ok, backend, note, meta = capture_macos(out_file, args.mode, args.window, region)
    elif ds == "wayland":
        ok, backend, note, meta = capture_linux_wayland(out_file, args.mode, args.window, region)
    elif ds == "x11":
        ok, backend, note, meta = capture_linux_x11(out_file, args.mode, args.window, region)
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
