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

# The Den's build transcript reads like a coding agent's: one expandable row per tool, thinking folded

## What

The console prints a tool call and its result as separate flat log lines, and thinking as one folded line. A person reading a build wants the shape the coding agents show: the user's message and the familiar's reply as messages, each tool call one row (`Read x`, `Edit x`, `Bash …`, `Check`) that expands to the exact command or arguments and the full output, and a Thinking block that expands. The tool row carries its status (ok, failed, refused) and never dumps raw JSON.

## Why

The owner asked for the OpenCode and Claude transcript shape: click to expand and read, not a wall of flat lines.

## Done when

A CT proves the console renders a message, a collapsed tool row whose expansion shows the command and full output, a failed tool row's status, and a collapsed Thinking block that expands; the live drive shows the same shape mid-build.

## Evidence

Filled at landing: what ran and where its output is.
