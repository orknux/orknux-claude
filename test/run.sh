#!/usr/bin/env bash
# Runs channel-check.ts in Bun's image - the plugin spawned over stdio, as Claude Code does, against a stub Orknux -
# exit-check.ts, the plugin exiting when Claude Code goes, and hook-check.ts, the activity hook run as Claude Code runs a hook: a command with its JSON on stdin.
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
docker run --rm -v "$HERE:/plugin:ro" oven/bun:1 sh -c 'cp -r /plugin /work && cd /work && bun install --no-summary >/dev/null 2>&1 && bun test/channel-check.ts && bun test/exit-check.ts && bun test/hook-check.ts'
