---
kind: work
status: open
updated: 2026-12-07
priority: P2
challenge: A
scores: 2,1,2,2,2
area: inference
plan: custom-endpoints
---

# A merged same-role run keeps one content part per row instead of joined text

## What

Most of the parts path already exists, but it runs only when a route places cache markers. Otherwise a merge of adjacent same-role rows concatenates their text with a blank line, in `squashSameRole` (`packages/server/src/domain/chat/assembly/role-squash.ts`, `MERGE_SEPARATOR`) and in the floor step (`packages/inference/src/plan/role-floor.ts`, `ROLE_MERGE_SEPARATOR`).

The pieces that exist today:

- SHAPE's `canonApart` (`shape.ts:635`) keeps stored rows apart when `explicitCacheMarkers` is set.
- The wire then groups them as parts: `openai-compat/body.ts` rule 9 makes one message of text parts, one per row. The AI SDK Anthropic converter groups consecutive same-role rows into one message of blocks.
- `backends/openai-compat/ollama-native.ts` is a string-only wire and joins parts with its own `PART_SEPARATOR`.
- `chat/substrate/wire-history.ts` `toContentParts` already projects a row's spans into parts.

Make the keep-apart path the default for every merging level, not only cache-marker routes:

- SHAPE and the floor step hand the wire separate rows, each with its speaker inline.
- The wire groups them as one message of parts, where it takes parts (OpenAI chat, Anthropic, Gemini, Responses).
- A string-only wire (Ollama native, text completion) joins them. That choice is a route fact, never a backend name.
- Keep one separator constant in one home. Today there are three copies.

Owner (deja:61275a0a-0c69-4e70-a7df-96caa953232b): "the old crunchy way is concatting adjacent things instead of like parts", and "i think we already do some of that which is how i knew to mention the content parts thing".

## Why

Joining text erases each row's boundary, so a model sees one blob where several people or notes spoke. Parts keep the boundary and still meet the role floor. Cache markers already need per-row parts on some routes.

## Done when

- Two adjacent user rows on a strict floor reach the Claude, OpenAI chat and Gemini bodies as one message with two text parts, each with its speaker.
- A string-only route sends them joined.
- SHAPE and the floor step build merges through one shared function.
- Each is proved red first.

## Evidence

Filled at landing: what ran and where its output is.
