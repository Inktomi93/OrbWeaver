---
kind: adr
status: active
updated: 2026-12-13
---

# Machine text neutralized at write

## Context

A plugin or the model can write text that holds macro syntax. Some writes store that text where a later render evaluates it, or make it a macro body. That render runs with the full registry and the room's live context, so a `{{getglobalvar}}` reads a value the writer was never granted, and a `{{setvar}}` writes room state. D352 and D353 cover reads of documents and stored story text. They do not cover these writes.

## Decision

Text a plugin or the model wrote passes through `neutralizeMacros` in `packages/kit/src/macro/content.ts` before it is stored or becomes a macro body. The text reads the same to a person, and no brace run survives as a macro opener. The write boundary neutralizes, not the reader, because the stored row reaches renders this writer never sees.

The places and their writers:

| Place | Writer | Home |
| - | - | - |
| A lore entry's content, through `worldInfo.upsertEntry` | the plugin guest | `buildPluginBridge` in `packages/server/src/domain/plugin/substrate/bridge.ts` |
| A plugin macro's answer, as a user-macro body | the plugin guest | `toDef` in `packages/server/src/domain/plugin/substrate/plugin-macros.ts` |
| A lore entry's key, keys and content from an analysis pass, applied now or stashed for confirm | the model | `ROUTE_APPLIERS` in `packages/server/src/domain/automation/engine/analysis-arm.ts` |
| A suggested steer, at the confirm stash | the model | `ROUTE_APPLIERS` in `packages/server/src/domain/automation/engine/analysis-arm.ts` |
| A prose rewrite, at the confirm stash | the model | `ROUTE_APPLIERS` in `packages/server/src/domain/automation/engine/analysis-arm.ts` |

A confirmed plugin act runs the bridge's own write again (`packages/server/src/domain/plugin/substrate/confirmed-act.ts`), so it has no neutralizer of its own. A confirmed analysis act applies the bytes the stash already neutralized.

The constraints:

- `neutralizeMacros` is the one primitive. No writer keeps a second implementation.
- A new place where a plugin or the model writes text into a macro-evaluated store or a macro body joins this table and neutralizes at its write.
- Text a host wrote is a template and keeps its macros.
- Machine text that never enters a macro-evaluated plane, such as analysis guidance injected as literal text or a plugin's display annotation, stays verbatim.

Cases: `tests/server/domain/plugin/substrate/guest-lore-write.suite.int.test.ts` · `tests/server/domain/chat/verbs/turn-plugin-macros.int.test.ts` · `tests/server/domain/automation/engine/analysis-lore-literal.int.test.ts` · `tests/kit/macro/neutralize-brace-runs.test.ts`.

## Consequences

A plugin or the model can write prose that mentions macro syntax, and it renders as literal braces. A plugin cannot write a macro that the engine runs.

## Alternatives rejected

Neutralizing at each reader: every render of the stored row would need it, and one missed reader evaluates the text. Refusing text that holds braces: it loses prose that only mentions them. A separate neutralizer per writer: several homes for one rule.
