---
kind: bug
status: open
updated: 2026-12-11
priority: P3
challenge: C
scores: 0,2,2,1,0
area: inference
plan: model-facts
---

# A chat turn moved to another route withholds an image, audio or video part that route's model does not take

## What

After route choice, the attachment fit checks the chosen route's stated input only for document files. Image, audio and video parts are judged by the converter alone. The verdict the chat domain uses before the turn checks the stated input for every kind. So a turn the selector moves to a route whose model states no image input still sends the image. First find a shipped or declared connection whose offered routes differ in media input; then apply the same capability check to every kind in the fit.

## Why

Two verdicts over the same part disagree, and the one that decides what the model receives is the weaker of the two.

## Done when

An executor test on a connection whose second route states no image input, with the turn composed onto that route, shows the image withheld and recorded, red against the current tree. If no reachable route pair differs in media input, the item closes with that evidence instead.

## Evidence

No reachable route pair differs in image, audio or video input, so nothing is built; a file part is the one kind a route pair can differ in, and the fit already checks it.

- Shipped rows: the curated rows that state generation input and are scoped to a wire are three: the Anthropic Messages row (text, image, file) in packages/inference/src/capability/sources/curated/anthropic.ts, the Gemini row on the Google wire (text, image, video, audio, file) and the Gemma 4 row on the Google wire (text, image) in packages/inference/src/capability/sources/curated/google.ts. Rows scoped to the Google chat-completions route do state input (google.ts, the onCompat rows): text, image, video and audio on that route against the native route's text, image, video, audio and file, and text and image for Gemma 4 on both; so they differ from the native route only in file. The Gemma 4 row's text and image match the unscoped Gemma 4 row beside it.
- Resolved pairs: a Gemini model on the Google provider resolves text, image, video, audio on its chat-completions route and the same plus file on its native route; a Claude model on OpenRouter resolves text and image on both its anthropic-messages and chat-completions routes. Sixteen curated model ids across the ten built-in providers that offer more than one chat api were compared route by route; none differed outside file.
- Other sources: the advertised Google list states no input, and the sibling-route tier copies one catalog row per model, so a model carries one input set on every route of a provider.
- Declared connections: a declared capability's routes carry features, extras and transport (packages/contracts/src/inference/provider-schema.ts), never an input list, so a user cannot make two routes of one connection differ in media input.
- The file kind is already judged per route: fitAttachmentsToRoute reads the chosen route's stated file input in packages/inference/src/roles/attachment-fit.ts.
- A curated row that scopes image, audio or video input to one wire or api would reopen this; none exists.
