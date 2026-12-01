---
kind: work
status: doing
updated: 2026-12-01
priority: P2
challenge: S
scores: 3,2,2,2,3
area: buddy
lane: buddy-guts
plan: buddy
---

# A build step opens the exact request the familiar sent: roles in order, the tools it offered, its thinking and the reply

## What

The wire-capture recorder already holds the model's-eye view — the FINAL provider request body per turn (messages in order with roles, the tool schemas, sampling and params), the outcome record's finish reason, token counts and tool-call names plus args, and with `WIRE_CAPTURE_REPLY=on` the literal reply bytes — spilled to JSONL so a restart does not erase it (packages/server/src/foundation/observability/debug/wire-capture.ts:1-64, contract at packages/contracts/src/debug). What a build cannot do is attribute any of it: `chatId` is optional, a familiar build has no chat, so its calls land anonymous among every other chat-less request, and the read is a token-gated host route (`/api/_debug/wire/captures`), never something the Den can show. Give each build step its own id on the wire record (run id + step) and read them back per build: opening a step shows the request as the model received it — every message in order with its role (system rules, the familiar's instructions, tool results, the user's ask), the tools offered with their schemas, the sampling and the window, what the model thought, the text it said and the tool calls it made. Redacted at the same boundaries the capture already enforces, host-only by default, and an owner-only read like `bugReportDiagnostics` for the in-app view.

## Why

Debugging a build means seeing what the agent saw and in what order, with which roles and tools — not the pretty transcript. The data is already recorded; only the attribution is missing.

## Done when

A recorded build's step opens the exact provider body with messages in order and their roles, the tool schemas offered and the params; the reply side names finish reason, tool calls with args, reasoning and text (text only when the reply switch is on); a step with no capture says so rather than showing an empty request; a non-owner cannot read another user's build request; a test proves attribution survives two builds interleaved on one server.

## Evidence

Filled at landing: what ran and where its output is.
