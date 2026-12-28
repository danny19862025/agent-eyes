# Mode 2 — Desktop, Window & Clipboard Auto-Capture Guide

Use this reference when the problem is visible on the user's desktop (a native
GUI app, terminal, IDE, browser window, or OS dialog) and the agent is running
locally on the user's machine.

## Quick Commands

```sh
# 1. Verify OS, display server, and installed capture tools
python3 scripts/capture_desktop.py --doctor

# 2. Capture the active (focused) window + redacted clipboard text
python3 scripts/capture_desktop.py --mode active --clipboard --out-dir .agent-eyes/before

# 3. List open windows, then capture a specific one by title/app substring
python3 scripts/capture_desktop.py --list-windows
python3 scripts/capture_desktop.py --mode window --window "VS Code" --out-dir .agent-eyes/before

# 4. Wait 3 seconds so the user can focus the app or open a dropdown/tooltip
python3 scripts/capture_desktop.py --mode active --delay 3 --out-dir .agent-eyes/before

# 5. Capture full screen (only when multi-window or OS bar context is required)
python3 scripts/capture_desktop.py --mode full --out-dir .agent-eyes/before
```

## Platform Support & Prerequisites

| Platform | Window / Screen Capture Backend | Clipboard Backend | Notes |
|---|---|---|---|
| **Linux (Wayland)** | `grim` (+ `hyprctl` / `swaymsg` for active/named windows), `spectacle` (KDE), or `gnome-screenshot` | `wl-paste` (`wl-clipboard`) | Install `grim wl-clipboard` on Hyprland/Sway; KDE ships `spectacle`. |
| **Linux (X11)** | `maim` + `xdotool` (best), `scrot`, ImageMagick `import`, `gnome-screenshot`, `xfce4-screenshooter` | `xclip` or `xsel` | Install `maim xdotool wmctrl xclip` for full active/named window support. |
| **macOS** | Built-in `screencapture` (+ `swift` from the Xcode command line tools, required for active/named windows) | Built-in `pbpaste` | Requires **Screen Recording** permission for the terminal/IDE in *System Settings → Privacy & Security → Screen Recording*. |
| **Windows & WSL** | Built-in PowerShell + `.NET System.Drawing` + Win32 DPI-aware `GetForegroundWindow`/`GetWindowRect` | Built-in `Get-Clipboard` | Works out of the box with zero extra installs, including from inside WSL via `powershell.exe`. |

If the requested window or region cannot be captured, the script exits with code
`1` and `"status": "error"`. It never captures the whole screen unless you pass
`--mode full`.

## Handling Headless / Remote Environments

If the AI agent runs in a cloud sandbox, Docker container, or SSH session
without `DISPLAY` / `WAYLAND_DISPLAY`:

- `capture_desktop.py` exits with code `2` and outputs `"status": "headless"`.
- Do **not** retry desktop capture in a loop. Tell the user concisely that the
  agent is running in a headless/remote environment without access to their
  local desktop display, and immediately offer:
  1. **Mode 1 (`inspect_web.mjs`)** for any web app or localhost server running
     in the workspace, and/or
  2. **Runtime context (`collect_context.py`)** to inspect logs, ports, tests,
     and recent git changes.

## Privacy Rules

1. Always prefer `--mode active` or `--mode window --window "<app>"` over
   `--mode full`.
2. If the user's open windows include password managers, banking tabs, or
   private chats, never target them and warn before using `--mode full`.
3. Never commit `.agent-eyes/` to version control; delete captures after
   verifying the fix.
