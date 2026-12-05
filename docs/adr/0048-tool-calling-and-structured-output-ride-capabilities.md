---
kind: adr
status: active
updated: 2026-09-23
---

# Tool calling and structured output ride capabilities

## Context

Not recorded in the ledger row.

## Decision

Tool/function calling + structured output: `ModelCapability` carries the gates (`tools?: {parallel}` · `output.structured?`). The `tool` history role lives on the provider WIRE axis (`HistoryRole`, the SDK message role in `packages/inference/src/contract/chat.ts`) — NEVER in kit `MESSAGE_ROLES`; `messages.role` stays `system|user|assistant`; tool exchanges persist as `ToolCallRecord[]` on the VARIANT. A replayed exchange is the SDK's `tool-call` and `tool-result` parts (D45), built by `toolCallPart` and `toolResultRow`. A tool rides as the SDK's function tool (`LanguageModelV4FunctionTool`), and a tool choice is the SDK's `LanguageModelV4ToolChoice`. **ONE registry (`domain/tool-use`), TWO wire projections:** the agent-sdk MCP server (SDK owns its loop) and OpenAI-wire `tools[]` where the CHAT DOMAIN owns the recurse loop (infra runners only shape wire); the registry reconciles with D46's `can()` capabilities — builtin/host and plugin tools are two sources of one registry. Structured output is a separate `response_format` axis (never rides tool_choice). The domain-side capability-gate warning codes live in `CHAT_WARNING_CODES`, not the infra tuple (`tools_unsupported` landed; `structured_output_unsupported` ships WITH the structured-output loop — no code without a real emit site).

## Consequences

Not recorded in the ledger row.

## Alternatives rejected

Not recorded in the ledger row.
