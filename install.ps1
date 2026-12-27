param(
  [Parameter(Position = 0)]
  [ValidateSet("antigravity", "claude", "codex", "workspace", "cursor", "all", "help")]
  [string]$Target = "help"
)

$ErrorActionPreference = "Stop"
$SkillSrc = Join-Path $PSScriptRoot "skills\agent-eyes"

function Copy-Skill($Dest) {
  $Parent = Split-Path -Parent $Dest
  if (!(Test-Path $Parent)) { New-Item -ItemType Directory -Path $Parent -Force | Out-Null }
  if (Test-Path $Dest) { Remove-Item -Recurse -Force $Dest }
  Copy-Item -Recurse -Force $SkillSrc $Dest
  Write-Host "Installed agent-eyes -> $Dest"
}

function Install-CursorRule {
  $DestDir = ".cursor\rules"
  if (!(Test-Path $DestDir)) { New-Item -ItemType Directory -Path $DestDir -Force | Out-Null }
  $DestFile = Join-Path $DestDir "agent-eyes.mdc"
  $Raw = Get-Content -Raw (Join-Path $SkillSrc "SKILL.md")
  $Body = $Raw -replace "(?s)^---.*?---\r?\n+", ""
  $Header = @"
---
description: Auto-inspect web apps (screenshots, DOM, console, network) or capture desktop/app windows so the user does not have to take screenshots to explain a problem.
globs:
alwaysApply: false
---

"@
  Set-Content -Path $DestFile -Value ($Header + $Body) -Encoding UTF8
  Copy-Skill ".agents\skills\agent-eyes"
  Write-Host "Installed Cursor rule -> $DestFile"
}

switch ($Target) {
  "antigravity" { Copy-Skill (Join-Path $HOME ".gemini\config\skills\agent-eyes") }
  "claude"      { Copy-Skill (Join-Path $HOME ".claude\skills\agent-eyes") }
  "codex"       { Copy-Skill (Join-Path $HOME ".codex\skills\agent-eyes") }
  "workspace"   { Copy-Skill ".agents\skills\agent-eyes" }
  "cursor"      { Install-CursorRule }
  "all" {
    Copy-Skill (Join-Path $HOME ".gemini\config\skills\agent-eyes")
    Copy-Skill (Join-Path $HOME ".claude\skills\agent-eyes")
    Copy-Skill (Join-Path $HOME ".codex\skills\agent-eyes")
  }
  default {
    Write-Host "Usage: .\install.ps1 <antigravity|claude|codex|workspace|cursor|all>"
    exit 0
  }
}

Write-Host ""
Write-Host "Done! Open a fresh session in your AI agent and ask it to inspect your app or screen."
