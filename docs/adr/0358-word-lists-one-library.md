---
kind: adr
status: active
updated: 2026-12-11
---

# Word lists: one library for bias, bans and slop

## Context

Logit bias, banned phrases and slop lists are all a phrase with a strength, edited today in separate per-preset editors, and a native slop list needs large lists with import, search and bulk edit. Engines differ: llama.cpp takes word keys but bans every token of a phrase, vLLM and KoboldCpp take only token ids for logit bias, and only KoboldCpp and the antislop proxy ban a phrase as a sequence.

## Decision

One Word lists library in settings holds named lists of phrases, each with one effect on a single scale from boost through push down to ban. A preset attaches lists by name and keeps a few inline extras; the preset's slop list points at a library list. One import path takes plain text, JSON, the antislop format and SillyTavern logit bias, with merge and duplicate rules. Users enter words only; orbweaver routes each entry to the connection's mechanism (logit bias through the server's tokenizer where it takes ids, the server's own phrase ban, the antislop proxy, or the native backtracking ban) and shows per entry what the active connection will do. Character and user names are always allowed. The native ban runs only on an unmetered row that opts in (`phraseBan`, D359) and declares prefill and logit bias, and slop bias only on an unmetered row; a metered connection says the lists are not used, in the preset deck (the D68 carve-out) and in the turn's notice. DRY sequence breakers stay inline chips in the preset.

## Consequences

- The library is the `word_lists` table (`packages/db/`) and the `word-lists` domain (`packages/server/src/domain/word-lists/`), with its wire shapes in `@orb/contracts/word-lists`. A rename is its own verb and can rename the list in every preset that names it, in one write; the presets that name a list are an op the preset domain owns.
- A preset stores `wordLists`, `slopList` and `wordExtras`; `bannedStrings` and `logitBias` are turn-only, written by the expansion in `packages/inference/src/plan/words.ts`. The v9 to v10 config lift moves stored banned phrases and bias entries into `wordExtras`.
- The matcher is `@orb/kit/phrase-ban`; the native ban wraps the openai-compat chat stream, and `wordLists.status` reads each entry's route with the same predicates a turn uses, as a closed route and reason union.
- Word lists are a portable kind: one file per list in a backup, an equal list reused on restore, and a per-list Export door.
- The client library is the `wordLists` config group (`packages/client/src/features/word-lists/`); the preset deck's Words section is the shared `WordsSection` component. One vocabulary names the scale's four steps and every route.

## Alternatives rejected

A fourth per-preset editor for slop lists: rejected, it duplicates lists across presets and adds a fourth import path. Typing token ids: rejected, every supported engine has a tokenize endpoint or takes words.
