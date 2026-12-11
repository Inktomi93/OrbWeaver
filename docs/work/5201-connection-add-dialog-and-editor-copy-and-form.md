---
kind: work
status: open
updated: 2026-12-11
priority: P3
challenge: D
scores: 1,0,0,1,0
area: client
plan: model-facts
---

# Connection add dialog and editor copy and form findings

## What

Fix the add dialog and editor findings in surface 1 of `reports/ux-reviewer/2026-12-09-inference-wrapup-surfaces.md`: the key asked twice, the repeated 'OpenAI-compatible' in the URL help, two inputs with no linked description, the model list open at rest, two meanings of 'Picked:', the 'Saving this changes' and 'Starts answering Responses' wording, and the `creditsReply` option shown as the raw id `openrouter`.

## Why

The UX review of the inference wrap-up found them; each reads as unfinished to a user adding a connection.

## Done when

Each listed finding is fixed and a rendered check of the add dialog and editor shows none of them.

## Evidence

Fixed: the key asked twice (the Saved key select shows only when a saved key exists, so the empty-state line is gone and both undescribed inputs with it); the repeated provider name in the URL help ("Your server's base URL."); List models says what it waits for (`LIST_MODELS_NEEDS_URL`, its description until a URL is typed); two meanings of Picked (the server-type source reads "Your choice" beside "Detected"); "If you save:" and "Starts using the X protocol" / "Stops using the X protocol"; `creditsReply` reads "OpenRouter's balance format" and says it needs a credits path. New CT "a Custom draft with no saved key asks for the key once, and List models says what it waits for" in `add-connection-own-server.ct.tsx`; red with the select drawn always (Expected count 0, Received 1) and red with the description dropped (Expected the description, Received empty). Ran: `pnpm test:ct tests/client/features/credentials`, 286 passed. NOT fixed: the model list open at rest in the editor. `ModelPicker` draws its list at the `grow` size by design (`listSize` in `packages/ui/src/primitives/command/variants.ts`), so collapsing it is a picker redesign; it is boarded as 5234.
