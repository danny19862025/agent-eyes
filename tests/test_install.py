import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]


@unittest.skipIf(sys.platform == "win32", "install.sh needs a POSIX shell")
class InstallTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.clone = self.root / "clone"
        self.project = self.root / "my project"
        self.project.mkdir()
        shutil.copytree(REPO / "skills", self.clone / "skills")
        shutil.copy(REPO / "install.sh", self.clone)

    def install(self, *args, cwd):
        return subprocess.run(
            ["bash", str(self.clone / "install.sh"), *args], cwd=cwd, capture_output=True, text=True
        )

    def test_workspace_installs_into_given_project(self):
        proc = self.install("workspace", str(self.project), cwd=self.clone)
        self.assertEqual(proc.returncode, 0, proc.stderr)
        self.assertTrue((self.project / ".agents/skills/agent-eyes/SKILL.md").exists())

    def test_cursor_installs_into_given_project(self):
        proc = self.install("cursor", str(self.project), cwd=self.clone)
        self.assertEqual(proc.returncode, 0, proc.stderr)
        self.assertTrue((self.project / ".cursor/rules/agent-eyes.mdc").exists())
        self.assertTrue((self.project / ".agents/skills/agent-eyes/SKILL.md").exists())

    def test_workspace_defaults_to_current_project(self):
        self.assertEqual(self.install("workspace", cwd=self.project).returncode, 0)
        self.assertTrue((self.project / ".agents/skills/agent-eyes/SKILL.md").exists())

    def test_workspace_refuses_to_install_into_its_own_clone(self):
        self.assertNotEqual(self.install("workspace", cwd=self.clone).returncode, 0)
        self.assertFalse((self.clone / ".agents").exists())


if __name__ == "__main__":
    unittest.main()
