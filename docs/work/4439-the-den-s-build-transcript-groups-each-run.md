---
kind: work
status: open
updated: 2026-12-01
priority: P2
challenge: B
scores: 2,1,1,2,1
area: client
plan: buddy
---

# The Den's build transcript groups each run of thoughts, commands and edits into one activity row

## What

Today the console prints a tool call and its result as separate flat log lines, and thinking as one folded line. The shape to build is the one OpenCode V2 ships (v2.3.0: "summarizes each run of tool calls and thoughts into one collapsible activity row"; `summarizeActivity` in packages/tui/src/routes/session/activity-summary.ts): the user's message is a message, the familiar's reply is a message, and every run of reasoning and tool calls BETWEEN two messages is ONE collapsible activity row. Its collapsed label counts the finished work as `3 commands, 1 edit, 2 thoughts, 4 reads` (only non-zero counts, pluralized; shell -> command, read -> read, edit/write/patch -> edit, anything else -> tool) and grows live as each step lands. While nothing has finished yet the label is the first running item's status, `Thinking…`, `Running command…` or `Preparing code…`, so a turn with no message yet still shows the row with its running state. Expanding a row shows each thought and each tool call inside it: the call's name, its status (ok, failed, refused), the exact command or arguments, and the full stored output. The familiar's prose is never swallowed into the row, and no row dumps raw JSON.

## Why

The owner corrected the first shape: not one row per tool. OpenCode folds each run of thoughts and tool calls into one activity row whose counts grow as it goes, and that is the shape to match.

## Done when

A CT proves: all thoughts and tool calls between two messages render as one collapsed activity row; while a step's model call is held the label reads its running status and the counts grow as each stored step and tool call lands; expanding the row shows a command's exact text and full output, an edit's arguments, and a failed tool's status; a reasoning-only run shows the thought inside the row, not as its own top-level line; no raw JSON anywhere. The live drive reads the same row mid-build.

## Evidence

Filled at landing: what ran and where its output is.
