"""Secret redaction shared by the clipboard and log readers."""

from __future__ import annotations

import re

KEY_NAME = (
    r"(?:api[_-]?key|access[_-]?key|private[_-]?key|secret|token|password|passwd|pwd)"
    r"(?:[_-]?key|[_-][\w-]{0,40})?"
)

SECRET_PATTERNS: list[tuple[re.Pattern[str], str]] = [
    # A log tail can end mid-key, so a missing END marker still redacts to the end.
    (
        re.compile(
            r"-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----.*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|\Z)",
            re.DOTALL,
        ),
        "[REDACTED_PRIVATE_KEY]",
    ),
    (
        re.compile(r"(?i)(authorization\\?[\"']?\s*[:=]\s*\\?[\"']?(?:bearer|basic|token)\s+)[^\s\"'\\]+"),
        r"\1[REDACTED]",
    ),
    (re.compile(r"(?i)\b(bearer\s+)[A-Za-z0-9\-._~+/]{8,}=*"), r"\1[REDACTED]"),
    (re.compile(r"\b[rs]k_(?:live|test)_\w{10,}"), "[REDACTED_API_KEY]"),
    (re.compile(r"\bsk-[\w-]{16,}"), "[REDACTED_API_KEY]"),
    (re.compile(r"\bgh[pousr]_[A-Za-z0-9]{20,}"), "[REDACTED_GITHUB_TOKEN]"),
    (re.compile(r"\bgithub_pat_\w{20,}"), "[REDACTED_GITHUB_TOKEN]"),
    (re.compile(r"\bAIza[\w-]{30,}"), "[REDACTED_GOOGLE_KEY]"),
    (re.compile(r"\bAKIA[0-9A-Z]{16}\b"), "[REDACTED_AWS_KEY]"),
    (re.compile(r"\bxox[baprs]-[\w-]{10,}"), "[REDACTED_SLACK_TOKEN]"),
    (re.compile(r"\beyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]*"), "[REDACTED_JWT]"),
    (re.compile(r"(?i)\b([a-z][a-z0-9+.-]{0,20}://[^\s:/@]*:)[^\s/@]+@"), r"\1[REDACTED]@"),
    # Quoted value; the opening quote may itself be escaped, as in JSON inside JSON.
    (
        re.compile(
            rf"(?i)({KEY_NAME}\\?[\"']?\s*[:=]\s*)(\\?[\"'])(?:(?!\2)(?:\\.|[^\n]))+"
        ),
        r"\1\2[REDACTED]",
    ),
    (
        re.compile(rf"(?i)({KEY_NAME}\\?[\"']?\s*[:=]\s*)[^\s\"'`,;\\]{{6,}}"),
        r"\1[REDACTED]",
    ),
]


def redact_secrets(text: str) -> str:
    """Redact common API keys, tokens, private keys, passwords, and URL credentials."""
    for pattern, replacement in SECRET_PATTERNS:
        text = pattern.sub(replacement, text)
    return text
