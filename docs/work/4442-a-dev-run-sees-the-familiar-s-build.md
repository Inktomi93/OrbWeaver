---
kind: work
status: doing
updated: 2026-12-01
priority: P2
challenge: S
scores: 3,3,2,2,3
area: buddy
lane: buddy-guts
plan: buddy
---

# A dev run sees the familiar's build from the inside: the loop's steps, the workbench's commands, the sandbox's refusals

## What

Each of the three subsystems keeps its own trace and nothing joins them while a build runs. The loop's decisions survive only as stored transcript rows (packages/server/src/domain/buddy/verbs/loop.ts logs a side-effect failure at :640 and nothing else); the workbench's output is a `buddy_build_logs` row a `logs <id>` call reads after the run (run-workbench.ts:49-63), with stops and host-command faults on the pino ring (:89-97, :117); the plugin guest's log reaches the browser bridge (`__orb.pluginLog`). There is no per-step server record, no live view, and the three formats are read after the fact. Add one owner-only read in the `bugReportDiagnostics` posture (authed, `isOwner`, never behind `/api/_debug`), a capped in-memory ring the loop, the workbench and the plugin guest each append one structured record to (run id, step, tool, the model's own answer size, command with exit and output-log id, refusal code), and `__orb.buddy()` over it so a spec and a dev run read it without a token.

## Why

The owner cannot get into the familiar's guts while it builds: the client's new dev bridge shows the Den's DOM, but a wrong tool call, a refused host command or a sandbox refusal is invisible until someone re-reads rows.

## Done when

A live dev build appends one record per loop step, per workbench command (with exit and the output log id) and per sandbox refusal (with its code) to the ring; the owner-only read returns them and a non-owner is refused; `__orb.buddy()` reads the same records from a dev-client e2e run; a server test proves the ring caps and keeps order, and a workbench refusal case proves the code is named rather than swallowed. Each step record carries the run-and-step id 4443's request inspector keys on, so the trace and the model's-eye request are one view of one step.

## Evidence

Filled at landing: what ran and where its output is.
