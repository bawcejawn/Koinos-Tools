#!/bin/bash
# Blocks Claude Code from editing sensitive files.
# Based on the official Claude Code hooks guide.
#
# Windows note for Carl (PowerShell is your everyday shell, but this hook is bash):
# Claude Code runs hooks with Git Bash, which comes with Git for Windows. It does not
# run them in PowerShell. You also need jq.
#   1. Install Git for Windows if "git" does not work in PowerShell: https://git-scm.com/download/win
#   2. In PowerShell run: winget install jqlang.jq
#   3. Close Claude Code and open it again.
# If jq is missing, this hook exits 2 and Claude Code blocks the edit. Do not turn the
# hook off to get past a file it is protecting (.env, .git, package-lock.json).
INPUT=$(cat)
FILE_PATH=$(echo "$INPUT" | jq -er '.tool_input.file_path // ""') || { echo "Blocked: can't read hook input (is jq installed? On Windows: winget install jqlang.jq)" >&2; exit 2; }
FILE_PATH="${FILE_PATH//\\//}"
PROTECTED_PATTERNS=(".env" ".git/" "package-lock.json")
for pattern in "${PROTECTED_PATTERNS[@]}"; do
  if [[ "$FILE_PATH" == *"$pattern"* ]]; then
    echo "Blocked: $FILE_PATH matches protected pattern '$pattern'" >&2
    exit 2
  fi
done
exit 0
