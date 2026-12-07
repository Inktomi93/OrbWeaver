---
kind: work
status: doing
updated: 2026-12-07
priority: P2
challenge: B
scores: 3,1,1,2,1
area: inference
lane: wt/agent-a159969a2e6762020
plan: model-facts
---

# HTTP wire, OpenAI-compatible and v4 backend outcomes have stated-value cases

## What

Cover the unasserted wire outcomes in `backends/http/`, `backends/openai-compat/`, `backends/v4/` and `backends/wire/`: chat-completions verbosity; response-cache headers, retention ownership and source-id redaction; secret-literal scrub for nested include bodies; rate-limit header families, retry abort, retry span events and committed no-retry; SSE malformed and over-limit frames; turn-span attributes; sanitizer bidi and truncation; error-body cap, reasoning key rename, response maps and bad-JSON success; rerank clamp, top_n and hit mapping; image-embed bodies and null slots; router image edits; the Ollama native request and reply translation; word bias and tokenize cancel; router reasoning details; v4 stream error parts, provider tools and content filter; prompt split system, item replay and tool-result-error warning; cache-marker depth, dynamic system and minimum floor; listing, routing, compression and witness refusals; BYOK cost; and the error-classify unreachable-code and status tables.

## Why

The audit found these outcomes either never run or run with nothing checking the value that reaches the vendor, storage or the user. Findings with lines are in `reports/test-audit/2026-12-07/` reports two, three, four and five.

## Done when

Each listed outcome has a case through `runChatTurn`, the role executor or the module's own door with a stated expected value, proved red against a planted break; findings shown unreachable are recorded with the reason.

## Evidence

Filled at landing: what ran and where its output is.
