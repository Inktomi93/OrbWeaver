---
kind: tooling
status: open
updated: 2026-12-13
priority: P3
challenge: C
scores: 1,1,1,1,1
area: tooling
plan: typed-enforcers
---

# Typed-enforcers review leftovers in the codemod lib, role rule and compiler worlds

## What

P3 findings from `reports/code-reviewer/2026-12-13-te-later-legs.md`, `reports/code-reviewer/2026-12-13-te-followup.md`, `reports/security/2026-12-13-te-roles-review.md` and the census lane: (1) move-import-names, single-field-result-to-void, local-constant-to-import, vars-to-infer-input, literal-to-binding and move-module-files keep private `readPlan` copies, and two codemods keep a comment-above walk that differs from `leadingComments` in the lib `members.ts`; (2) `tooling/src/snap/ops/flags-support.ts` exports its own `MS_PER_SECOND`, which `orb/no-local-shared-constant` passes because it is exported; (3) the MutantWorld `[Symbol.dispose]` throws EBADF after the compiler dies, so `api.close()` never runs, and the `judge` comment claims a compiler-side program handle that 7.1.1-rc does not hold; (4) `orb/no-role-comparison` cannot see the DDL role predicates in `packages/db/src/schema/chat.ts` (`chat_participants_chat_host_unique`) and `users.ts` (`users_agent_shape`): convert the host index through a generated migration or record in invariant 6 that DDL sits outside the rule; (5) inside a `sql` template a role value typed as a two-role union passes, while the same value in a drizzle `eq` is refused; (6) in unwired literal-hits, a `//` comment directly before a trailing JSDoc block at the end of a file is classified `jsdoc`; (7) `orb/no-unsafe-cast` passes a cast to a union that holds a brand or witness (`raw as ProbeId | number`) and never inspects angle-bracket casts, which the sibling rules in `principal.ts` and `confirmed-action-mint.ts` treat as casts; (8) `matchKind` in `tooling/src/codemods/lib/site-key.ts` keys a whole `import_statement` match as `value`; (9) drop-proven-cast-id matches only bare `castId(...)` while the checker also counts `ids.castId(...)`, so mixed files key ordinals differently; (10) the compiler-sites `outermost` comment says the outer edit rewrites the inner text, but an add-property outer only inserts, so the inner fix waits for the next run.

## Why

Each is a gap the reviews found outside the merged items done lines; none has a live wrong result today.

## Done when

Every codemod reads plans through the lib and walks comments through `members.ts`; `flags-support.ts` imports the kit constant; MutantWorld closes the API even when dispose throws, with a test; the DDL predicates are converted or ruled out of scope in invariant 6; the raw `sql` union case is refused with a test row; a `//` comment before a trailing JSDoc block is classified `comment`, with a test row; union and angle-bracket casts to a brand or witness are refused, with rows; an import match keys as its own kind; drop-proven-cast-id counts member-call `castId` the way the checker does, with a mixed fixture; the `outermost` comment matches the behavior or add-property inner fixes apply in the same run.

## Evidence

Filled at landing: what ran and where its output is.
