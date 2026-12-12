---
kind: work
status: open
updated: 2026-12-12
priority: P3
challenge: C
scores: 1,1,2,0,0
area: rpg
plan: typed-enforcers
---

# The RPG state-round reply is read through the schema its grammar is built from

## What

Make one per-entry schema the only spelling of a patch entry. In `packages/contracts/src/rpg/structured-patch.ts`, move the member builder out of `stateRoundPatchSchema` into `patchEntrySchema(tools)`: a discriminated union on `plane` of the strict per-tool members and the no-changes member. Declare it with `satisfies` if Biome misreads the zod `discriminatedUnion`. Build `stateRoundPatchSchema` as the strict `changes` array of it. Delete the hand interfaces `PatchValueEntry`, `PatchNoChangesEntry` and `PatchReply`, and the hand reader `readEntry` with its `ReadEntry`; the entry type is `z.infer` of the builder, an internal shape that is schema-first. `patchChangesToToolCalls` parses each element with `patchEntrySchema(tools).safeParse` and maps the failure to a typed refusal. Add a tuple `PATCH_REFUSALS` with unknown tool (no discriminator match on `plane`), unknown field (the issue is on `field`), call out of range, item out of range (the issues on `call` and `item`) and malformed value (any other issue: a wrong type or an unrecognised key). A total `Record` over the tuple gives each refusal its `RpgUnassembledValue` path and message, so each named cause keeps its words (`UNASSEMBLED_PATH`, `ID_RANGE`, the 'offered no tool by that name' and 'has no such field' sentences) and a new cause fails `tsc` until it has one. A refused entry joins its plane's unassembled row exactly as `placement` does now. An element that is not an object with a string `plane` still counts as `unreadable`. One refused entry never drops the others. `placement` keeps only the leaf lookup, because the schema's own range check replaces `isPatchIndex`. The no-tools case, which `z.discriminatedUnion` refuses where `z.union` of no members already fails, keeps its current refusal.

Open point: Behaviour change, default stated. An entry with a wrong-typed `value`, `call` or `field` is counted as `unreadable` today and the model gets no correction row. Under the typed refusals it becomes a recorded `malformed value` row. Default: record it, because an uncounted drop teaches the model nothing; `unreadable` keeps only non-objects and entries with no string `plane`.

Codemod: none. One contracts file and its tests; hand-edit.

Design corrections: no `satisfies` on the entry schema; if the builder's inferred type is too wide, state the entry type through `toZod<T>()` or fix the builder. The members are built from a runtime tool list, so `z.infer` of the entry schema has a string plane; state that inferred type in the item's done line. Map refusals from named zod issue codes (`invalid_union_discriminator`, `invalid_enum_value`, `too_big`, `invalid_type`), not from issue path shape. The strict object follows the 3121 ruling on model-authored data.

## Why

A reader that restates the grammar's shape by hand drifts from it, and nothing links the two. The grammar and the reader should be the same schema, so a field added to one is read by the other and every refusal has a name.

## Done when

`structured-patch.ts` has no hand entry interface, no `readEntry` and no `isRecord` entry reader; each entry is read by `safeParse` on the entry schema from the builder that makes the grammar. `tests/contracts/rpg/structured-patch-public-contract.contract.test.ts` passes and gains one case per refusal (unknown tool, unknown field, call out of range, item out of range, a non-string value, an unrecognised key), each placed among good entries, showing the good entries still apply and the refused one is recorded with its cause's message. `pnpm lint:eslint` is clean on the file with `orb/no-unsafe-cast` on.

## Evidence

Filled at landing: what ran and where its output is.
