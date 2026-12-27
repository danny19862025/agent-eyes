"""Runs capture_desktop.py with stub capture tools, so the real screen is never read."""

import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).resolve().parents[1] / "skills/agent-eyes/scripts/capture_desktop.py"
SAVE_LAST_ARG = 'echo "$0 $*" >> "$CALLS"; for last; do :; done; echo png > "$last"'
SWAY_TREE = {
    "name": "root",
    "nodes": [
        {
            "name": "code",
            "type": "workspace",
            "rect": {"x": 0, "y": 0, "width": 1920, "height": 1080},
            "nodes": [
                {
                    "name": "main.py",
                    "app_id": "code",
                    "pid": 5,
                    "focused": True,
                    "rect": {"x": 10, "y": 20, "width": 300, "height": 200},
                }
            ],
        }
    ],
}


@unittest.skipUnless(sys.platform == "linux", "stubs Linux capture tools")
class CaptureDesktopTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.bin = self.root / "bin"
        self.bin.mkdir()
        self.calls = self.root / "calls"
        self.calls.touch()

    def stub(self, name, body):
        path = self.bin / name
        path.write_text(f"#!/bin/sh\n{body}\n")
        path.chmod(0o755)

    def capture(self, *args, display="x11"):
        env = {"PATH": str(self.bin), "CALLS": str(self.calls), "PYTHONDONTWRITEBYTECODE": "1"}
        env |= {"DISPLAY": ":99"} if display == "x11" else {"WAYLAND_DISPLAY": "wayland-9"}
        proc = subprocess.run(
            [sys.executable, str(SCRIPT), "--out-dir", str(self.root / "out"), *args],
            env=env, capture_output=True, text=True, timeout=40,
        )
        self.assertEqual(proc.stderr, "")
        return proc.returncode, json.loads(proc.stdout)

    def test_full_mode_captures_screen(self):
        self.stub("maim", SAVE_LAST_ARG)
        code, result = self.capture("--mode", "full")
        self.assertEqual((code, result["status"]), (0, "ok"))
        self.assertTrue(os.path.exists(result["screenshot_path"]))

    def assert_refuses_without_capturing(self, *args, display):
        code, result = self.capture(*args, display=display)
        self.assertEqual((code, result["status"]), (1, "error"))
        self.assertIsNone(result["screenshot_path"])
        self.assertIn("--mode full", result["error"])
        self.assertEqual(self.calls.read_text(), "")

    def test_missing_window_never_captures_full_screen_on_x11(self):
        self.stub("maim", SAVE_LAST_ARG)
        self.stub("xdotool", "exit 1")
        self.assert_refuses_without_capturing("--mode", "window", "--window", "Nope", display="x11")

    def test_unknown_active_window_never_captures_full_screen_on_x11(self):
        self.stub("maim", SAVE_LAST_ARG)
        self.stub("xdotool", "exit 1")
        self.assert_refuses_without_capturing("--mode", "active", display="x11")

    def test_missing_window_never_captures_full_screen_on_wayland(self):
        self.stub("grim", SAVE_LAST_ARG)
        self.stub("swaymsg", f"echo '{json.dumps(SWAY_TREE)}'")
        self.assert_refuses_without_capturing("--mode", "window", "--window", "Nope", display="wayland")

    def test_failed_region_never_captures_full_screen(self):
        self.stub("scrot", SAVE_LAST_ARG)
        self.assert_refuses_without_capturing("--region", "0,0,10,10", display="x11")

    def test_sway_window_query_matches_app_not_workspace(self):
        self.stub("grim", SAVE_LAST_ARG)
        self.stub("swaymsg", f"echo '{json.dumps(SWAY_TREE)}'")
        code, result = self.capture("--mode", "window", "--window", "code", display="wayland")
        self.assertEqual((code, result["window"]["title"]), (0, "main.py"))
        self.assertIn("-g 10,20 300x200", self.calls.read_text())

    def test_sway_is_used_when_hyprctl_is_installed_but_not_running(self):
        self.stub("grim", SAVE_LAST_ARG)
        self.stub("hyprctl", "exit 1")
        self.stub("swaymsg", f"echo '{json.dumps(SWAY_TREE)}'")
        code, result = self.capture("--mode", "active", display="wayland")
        self.assertEqual((code, result["window"]["title"]), (0, "main.py"))

    def test_x11_window_query_is_literal_text(self):
        self.stub("maim", SAVE_LAST_ARG)
        self.stub("xdotool", 'echo "$*" >> "$CALLS"; echo 42')
        self.capture("--mode", "window", "--window", "C++ (debug)")
        self.assertIn(r"C\+\+", self.calls.read_text())

    def test_invalid_region_reports_json_error(self):
        self.stub("maim", SAVE_LAST_ARG)
        for region in ("foo", "1,2,3", "0,0,0,10", "a,b,c,d"):
            with self.subTest(region):
                code, result = self.capture("--region", region)
                self.assertEqual((code, result["status"]), (1, "error"))
                self.assertIn("x,y,w,h", result["error"])

    def test_image_in_clipboard_is_a_warning(self):
        self.stub("maim", SAVE_LAST_ARG)
        self.stub("xclip", r"printf '\211PNG\377\376'")
        code, result = self.capture("--mode", "full", "--clipboard")
        self.assertEqual((code, result["clipboard_path"]), (0, None))
        self.assertIn("text", result["warnings"][0])

    def test_hanging_tool_reports_json_error(self):
        self.stub("maim", "exec /bin/sleep 60")
        code, result = self.capture("--mode", "full")
        self.assertEqual((code, result["status"]), (1, "error"))
        self.assertIn("timed out", result["error"])

    def test_stale_capture_is_not_reported_as_new(self):
        out = self.root / "out"
        out.mkdir()
        (out / "capture.png").write_text("old")
        self.stub("maim", "exit 0")
        code, result = self.capture("--mode", "full")
        self.assertEqual((code, result["status"]), (1, "error"))


if __name__ == "__main__":
    unittest.main()
