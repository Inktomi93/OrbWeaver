---
kind: adr
status: active
updated: 2026-12-02
---

# A buddy's ask holds its turn, and the answer resumes the same build

## Context

`ask_user` was a call the loop treated as the end of a turn: the build finished with an open question, its row claimed it had `replied`, and the user's answer queued a second build. That is two builds, two workload rows and a queue line for one conversation, and it made the session's state (`asking`) disagree with the ledger. D364 rules one build active per user, so a second build is also the only way the old shape could fail: the answer met the one-active refusal. OpenCode's `question` tool is the working shape: its call awaits the form inside the turn and returns the user's answer as the call's own result, and the model continues in the same turn.

## Decision

The `ask_user` call awaits inside its build. It publishes the run's pending ask, raises `buddy-needs-input` when the question opens, and waits on the build's own signal; `buddy.send` with text hands the answer to that ask and returns the same build's workload id, so the answer becomes the call's result content and the next step of the SAME build. A call answered after its build ended (a cancel, the inactivity ceiling) is not stored, so a question never reads as closed by an answer that no turn read.

A build's end names what it did. `BUDDY_BUILD_ENDS` and `BUDDY_BUILD_OUTCOMES` gain `asked`: a build abandoned while its question is open ends `asked`, never `replied`. That end raises no notice of its own, because the question's notice already told the user; `replied` therefore never hides an open question.

The session's wait has two halves, the record first: a session asks while its newest assistant step holds an `ask_user` call that no later tool entry answers, or while its running build holds a published pending ask. The record half feeds the rail's activity, `listSessions.asking` and the console's row, and survives a restart; the live half exists because a backend that runs its own tool rounds (the Agent SDK wire) stores its step only when the turn ends, so the record cannot show the question while it waits. A `user` entry newer than the step closes the question, and only a tool entry after the step answers its calls: a stateless provider or a recorded corpus reuses a call id across steps, and an earlier entry answered an earlier call.

Homes: the awaiting handler, the pending ask and the notice in `packages/server/src/domain/buddy/verbs/agent-tools.ts`; the answer hand-over, the dying ask's throw and `END_KIND` in `.../verbs/loop.ts`; the unanswered-ask walk and the wait both verbs read in `.../persistence/loop.ts`; the end tuples in `packages/contracts/src/workloads/result.ts` and `packages/contracts/src/buddy/index.ts`; the waiting row, the open choices and the console's enabled prompt in `packages/client/src/features/buddy/`.

## Consequences

A question holds a workload row for as long as its user takes; the inactivity ceiling and a cancel still end it, and that end is `asked`. A crash or restart closes the question rather than leaving it open: `openBuild` answers every unanswered call before the next step sends. On the Agent SDK wire the question's step lands only when the turn ends, so the console reads the wait from the live run and shows no question text until the answer resumes it; the frontend wire shows both. `BUDDY_BUILD_OUTCOMES` feeds the `buddy_builds_outcome_check` constraint, so the new member ships a numbered buddy migration. A build's answer path no longer resolves the connection or reads the budget: the build it resumes already did, and the answer is not a new build.

## Alternatives rejected

- Ending the turn on the ask and starting a second build for the answer: rejected, it costs a queue line and a second workload row for one conversation, and the second build meets the one-active refusal.
- A live-map `pendingAsk` as the only source: rejected, it dies on restart and duplicates the record's own unanswered-ask rule. The record is the derivation; the live map only covers a backend whose step lands after the wait.
- Keeping `replied` for a build abandoned at a question: rejected, the ledger would name an end the build never reached.
