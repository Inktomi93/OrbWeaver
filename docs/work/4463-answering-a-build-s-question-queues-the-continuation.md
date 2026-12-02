---
kind: bug
status: doing
updated: 2026-12-02
priority: P1
challenge: S
scores: 2,2,3,2,3
area: server
lane: ask-holds-turn
plan: buddy
---

# Answering a build's question queues the continuation behind the build that asked

## What

Live on flash-next a familiar asked a design question and waited; choosing one of the offered answers sent the reply as a NEW build while the asking build looked active, so the Den sat on "This build waits for a free worker" with the old step still reading "Running ask_user…" for over 100 seconds. THE TARGET IS THE HARNESS BEHAVIOUR (owner ruling), and reading OpenCode's source settles what that is: its `question` tool's `execute` AWAITS `forms.ask(...)` and returns `User has answered your questions: … continue with the user's answers in mind` (upstream `tool/plugin/question.ts`, the core package's session tree), so the turn stays open, the worker stays held, and the answer RESUMES THE SAME TURN. Ours does the opposite: `loop.ts:552` ends the build at the ask and the answer arrives as a second workload, which the kind excludes (`excludes: ["buddy-build"]`) — so it queues behind a build that already ended, and the ledger says `replied` (`:906`, and `BUDDY_BUILD_ENDS` has no `asked`). Correct shape: the ask holds its turn open, the answer resumes that build with the answers as the tool's own result content, no second workload and no queue; while the question is open the row says it is waiting for you (not `Running ask_user… WORKING`), and it ends the moment the answer lands. Evidence: snap stage run slots `main-2915722-2026-12-01T21-50-40-598Z` and `main-2930331-2026-12-01T21-52-38-186Z` (at `t+100249ms` still "waits for a free worker").

## Why

Both harnesses a person already uses await the answer inside the turn; ending our build and queueing the answer is what makes the one flow the familiar exists for feel like a deadlock.

## Done when

Ask -> answer keeps ONE build: the asking turn awaits, the answer resumes it as the question tool's result content, no second workload is created and no queue line appears; the row reads as waiting-for-you while open and ends when the answer lands; the ledger's end names what the build actually did (`asked` where a build is abandoned at a question). A test drives ask -> answer -> the same build's next step visible with one workload row throughout, and the ruling is recorded where buddy law lives (D364 amendment or a new ADR — the buddy plan's design.md is at its byte cap).

## Evidence

Filled at landing: what ran and where its output is.
