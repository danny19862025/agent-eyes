#!/usr/bin/env bash
set -euo pipefail

# One-command installer for agent-eyes across Google Antigravity, Claude Code,
# OpenAI Codex, Cursor, and workspace .agents/skills/ folders.

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SKILL_SRC="$SCRIPT_DIR/skills/agent-eyes"

usage() {
  cat <<'EOF'
Usage: ./install.sh <target>

Targets:
  antigravity   Install globally for Google Antigravity (~/.gemini/config/skills/agent-eyes)
  claude        Install globally for Claude Code (~/.claude/skills/agent-eyes)
  codex         Install globally for OpenAI Codex (~/.codex/skills/agent-eyes)
  workspace     Install into current directory's .agents/skills/agent-eyes (Antigravity + Codex + shared repos)
  cursor        Install into current directory's .cursor/rules/agent-eyes.mdc + .agents/skills/agent-eyes
  all           Install globally for Antigravity, Claude Code, and OpenAI Codex

Examples:
  ./install.sh antigravity
  ./install.sh claude
  ./install.sh codex
  ./install.sh workspace
  ./install.sh all
EOF
}

copy_skill() {
  local dest="$1"
  mkdir -p "$(dirname "$dest")"
  rm -rf "$dest"
  cp -R "$SKILL_SRC" "$dest"
  chmod +x "$dest/scripts/"*.py "$dest/scripts/"*.mjs
  echo "Installed agent-eyes -> $dest"
}

install_cursor_rule() {
  local dest_dir=".cursor/rules"
  local dest_file="$dest_dir/agent-eyes.mdc"
  mkdir -p "$dest_dir"
  {
    echo "---"
    echo "description: Auto-inspect web apps (screenshots, DOM, console, network) or capture desktop/app windows so the user does not have to take screenshots to explain a problem."
    echo "globs:"
    echo "alwaysApply: false"
    echo "---"
    echo ""
    awk 'BEGIN{fm=0} /^---$/{fm++; next} fm>=2{print}' "$SKILL_SRC/SKILL.md"
  } > "$dest_file"
  copy_skill ".agents/skills/agent-eyes"
  echo "Installed Cursor rule -> $dest_file (with scripts/references in .agents/skills/agent-eyes)"
}

if [[ $# -lt 1 ]]; then
  usage
  exit 1
fi

case "$1" in
  antigravity)
    copy_skill "$HOME/.gemini/config/skills/agent-eyes"
    ;;
  claude)
    copy_skill "$HOME/.claude/skills/agent-eyes"
    ;;
  codex)
    copy_skill "$HOME/.codex/skills/agent-eyes"
    ;;
  workspace)
    copy_skill ".agents/skills/agent-eyes"
    ;;
  cursor)
    install_cursor_rule
    ;;
  all)
    copy_skill "$HOME/.gemini/config/skills/agent-eyes"
    copy_skill "$HOME/.claude/skills/agent-eyes"
    copy_skill "$HOME/.codex/skills/agent-eyes"
    ;;
  -h|--help)
    usage
    exit 0
    ;;
  *)
    echo "Unknown target: $1" >&2
    usage
    exit 1
    ;;
esac

echo ""
echo "Done! Open a fresh session in your AI agent and ask it to inspect your app or screen."
