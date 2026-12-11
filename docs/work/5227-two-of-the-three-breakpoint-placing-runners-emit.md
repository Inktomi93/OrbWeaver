---
kind: work
status: open
updated: 2026-12-11
priority: P3
challenge: C
scores: 1,1,0,1,1
area: inference
---

# Two of the three breakpoint-placing runners emit the cache log line on a turn that placed none, against the owner's stated gate

## What

`emitTurnReceipts` states its gate in its TSDoc (`language-model/result.ts:265-266`: the placement, never the dialect), and openai-compat `chat.ts` follows it. `responses.ts` and `anthropic-messages/chat.ts` pass `cache` unconditionally. Anthropic's comment there gives the opposite reason: one number for both the log and the span, and the span is ungated on purpose (`http/turn-span.ts:51-53`). Probed at `1fb8518ad0`: a zero-marker responses turn logs `provider.cache` with `breakpointsPlaced: 0` beside `cacheReadTokens: 384`, and an anthropic turn with prompt cache off logs `breakpointsPlaced: 0`. A zero-marker chat-completions turn logs nothing. The non-zero case is pinned on chat and anthropic; no runner pins the zero case.

## Why

Two written rulings disagree and the runners split along them, so one log line means different things per wire.

## Done when

Rule between the owner's TSDoc and the anthropic comment. Align all three runners to the ruling and amend the comment that loses, in the same change. Plant a zero-placement assertion on each of the three runners, red before the change on whichever runners move.

## Evidence

Ruled: the TSDoc wins — the cache-line gate is placement (the placer wrote breakpoints), never dialect: owner-attributed against an anonymous comment, already implemented in openai-compat chat, and the span's own ungated reason (its absence would read as a turn that never tried) governs the span, not a log mirror. The losing comment's fact survives: the placement number is still computed once and both surfaces report that number; only the log's emission is gated. `packages/inference/src/backends/openai-compat/responses.ts` and `packages/inference/src/backends/anthropic-messages/chat.ts` now spread their cache argument on `breakpointsPlaced > 0`, matching `chat.ts`; the anthropic comment is amended to state the two gates. Zero-placement pins planted on all three runners, red before the change on the two movers: the enabled-false anthropic turn and the no-marker responses route each logged a zero-breakpoint cache line. After: 146/146 across the three files, and body-shaping's pin passed before AND after, as an already-gated runner must. Full typecheck green.
