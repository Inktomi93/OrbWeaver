---
kind: bug
status: open
updated: 2026-12-02
priority: P1
challenge: S
scores: 2,2,3,2,3
area: server
plan: buddy
---

# Answering a build's question queues the continuation behind the build that asked

## What

Live on flash-next a familiar asked a design question and waited. Choosing one of the offered answers sent the reply as a NEW build while the asking build still looked active, so the Den sat on "This build waits for a free worker" with the old step still reading "Running ask_user…" for over 100 seconds, and the composer said "You can send once this build ends". Reading the loop shows the ask does NOT hold the worker (`loop.ts:552` returns `continues: false`, `:906` maps it to `{ end: "replied" }`), so the wait is an ordering race and a rendering lie, not a squatting build — and the end label is wrong, because the familiar did not reply, it asked. THE TARGET IS THE HARNESS BEHAVIOUR (owner ruling): as in OpenCode and Claude Code, the question IS the familiar's message — the turn ends at the ask, the session goes idle with no worker concept visible, and the person's answer is the next user turn carrying that history. So: the ask renders as a message (it already does) and never as a live activity row; the build ends as `asked`, not `replied`; the answer starts the next turn with nothing queued behind the build that asked; and no surface says a person must wait for their own build. Evidence: snap stage run slots `main-2915722-2026-12-01T21-50-40-598Z` (the click that missed, screen unchanged) and `main-2930331-2026-12-01T21-52-38-186Z` (at `t+100249ms` still "waits for a free worker").

## Why

Every coding harness a person already uses ends the turn at a question and treats the answer as the next message; making the ask a live tool row plus a queued build is what makes this feel unlike them, and it deadlocks the one flow the familiar exists for.

## Done when

Ask -> answer behaves as it does in the harnesses: the question is a message, its call is ended at the ask (status not running), the build's ledger end says `asked`, the answer starts the next turn with no queue line and no "wait for your build" copy, and one active workload exists at a time; a test drives ask -> answer -> next step visible, and a second drives it while a previous workload is still finalising so the race is covered. The ruling is recorded where buddy law lives (a D364 amendment or a new ADR — the buddy plan's design.md is at its byte cap, so do not squeeze it in).

## Evidence

Filled at landing: what ran and where its output is.
