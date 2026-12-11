---
kind: work
status: open
updated: 2026-12-11
priority: P3
challenge: C
scores: 1,1,0,1,0
area: client
plan: model-facts
---

# A rendered check of the llama.cpp tools refusal needs a corpus room that offers tools

## What

The 5106 refusal ('This server refused tool calls.' and 'Stop sending tools to this connection') answers only a turn that carries tools (turnCarriesTools in packages/server/src/domain/chat/engine/pipeline.ts). No corpus room attaches a tool, so reply-failure-notice.ct.tsx cannot drive it; an attempt on a llama-cpp connection showed no fact line. The words and the fix are covered at the server and word-table layers only.

## Why

The rendered line and its fix button have no check. Found while staging 5203.

## Done when

A corpus room offers a tool to a llama-cpp connection, and a reply-failure CT shows the refusal line, clicks the fix and asserts the connection.applyServerFix call.

## Evidence

Stageable without a corpus change; the item's premise (no room offers a tool) is refuted. The hosted corpus room offers its characters the reaction tool when `charactersCanReact` is set (the way `uncomposableChat` in `reply-failure-notice.ct.tsx` already does), and the tool rides once the connection states `tools`. New CT in `tests/client/features/chat/components/reply-failure-notice.ct.tsx`: a connection on the server type whose row states the `llama-cpp-jinja` spelling, the scripted server answering "tools param requires --jinja flag" with a 400, a positive control that the refused request carried `tools`, the line `TOOLS_REFUSED_LINE`, a click on `STOP_SENDING_TOOLS_NAME`, and `connection.applyServerFix` called with `{ kind: "tools-off" }`. Red: with `applies` in `SPELLED_REFUSALS["llama-cpp-jinja"]` (`packages/inference/src/backends/openai-compat/server-refusals.ts`) returning false, the line is not found ("Expected: This server refused tool calls."). The earlier attempt showed no fact line because the connection stated no `tools`, so the pipeline dropped them. Ran: the whole file, 24 passed.
