import json
import sys
import tempfile
import time
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "skills/agent-eyes/scripts"))

from capture_desktop import redact_secrets
from collect_context import tail_log

SECRET = "hunter2222hunter2222"

LEAKY_LINES = {
    "plain": f"password={SECRET}",
    "env prefix": f"DB_PASSWORD={SECRET}",
    "env suffix": f"AWS_SECRET_ACCESS_KEY={SECRET}",
    "jwt secret": f"JWT_SECRET={SECRET}",
    "json": json.dumps({"password": SECRET}),
    "escaped json": json.dumps(json.dumps({"password": SECRET})),
    "quoted with spaces": f'password="my {SECRET} phrase"',
    "quoted with other quote": f"password=\"it's {SECRET}\"",
    "camel case": f'accessToken: "{SECRET}"',
    "url credentials": f"postgres://user:{SECRET}@db.internal/app",
    "url without user": f"redis://:{SECRET}@cache:6379",
    "bearer": f"Bearer {SECRET}",
    "basic auth": f"Authorization: Basic {SECRET}",
    "github pat": f"github_pat_{SECRET}",
    "slack": f"xoxb-{SECRET}",
    "stripe": f"sk_live_{SECRET}",
}


class RedactionTests(unittest.TestCase):
    def test_clipboard_redacts_secret(self):
        for name, line in LEAKY_LINES.items():
            with self.subTest(name):
                self.assertNotIn(SECRET, redact_secrets(line))

    def test_log_tail_redacts_secret(self):
        with tempfile.TemporaryDirectory() as tmp:
            log = Path(tmp, "app.log")
            log.write_text("\n".join(LEAKY_LINES.values()))
            for name, line in zip(LEAKY_LINES, tail_log(log, 100)["tail"], strict=True):
                with self.subTest(name):
                    self.assertNotIn(SECRET, line)

    def test_log_tail_redacts_private_key_that_starts_before_the_tail(self):
        key = "\n".join(["-----BEGIN PRIVATE KEY-----", *[SECRET] * 20, "-----END PRIVATE KEY-----"])
        with tempfile.TemporaryDirectory() as tmp:
            log = Path(tmp, "app.log")
            log.write_text(f"start\n{key}\nlast line")
            result = tail_log(log, 5)
        self.assertNotIn(SECRET, "\n".join(result["tail"]))
        self.assertEqual(result["tail"][-1], "last line")

    def test_ordinary_diagnostics_are_kept(self):
        for line in (
            "SyntaxError: Unexpected token '<'",
            "max_tokens: 200000",
            "GET http://localhost:3000/users/@me 404",
            "tokenizer=cl100k_base",
        ):
            with self.subTest(line):
                self.assertEqual(redact_secrets(line), line)

    def test_long_line_is_fast(self):
        started = time.monotonic()
        redact_secrets("a" * 300_000)
        self.assertLess(time.monotonic() - started, 2)


if __name__ == "__main__":
    unittest.main()
