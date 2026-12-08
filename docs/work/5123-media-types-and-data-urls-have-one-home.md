---
kind: work
status: open
updated: 2026-12-08
priority: P3
challenge: C
scores: 1,0,1,1,1
area: inference
plan: model-facts
---

# Media types and data URLs have one home in inference

## What

- `packages/inference/src/plan/media.ts:573` `PNG_MIME`, `packages/inference/src/backends/openai-compat/router-frames.ts:46` and `backends/openai-compat/images.ts:30` `PNG_MEDIA`: one exported constant.
- `packages/inference/src/roles/attachment-fit.ts:35` `PDF`: import `PDF_MEDIA_TYPE` from `packages/inference/src/contract/chat.ts`.
- `packages/inference/src/roles/attachment-fit.ts:136` `baseTypeOf` and the inline copy at `packages/inference/src/roles/document-upload.ts:83`: one exported function.
- `packages/inference/src/plan/media.ts:604` `toImageUrl` and `packages/inference/src/contract/chat.ts:196`: one `dataUrlOf` beside `DATA_URL_RE` in `packages/inference/src/contract/wire-vocabulary.ts`.
- `packages/inference/src/backends/wire/anth-image-block.ts:31` `match.groups["mime"] ?? "image/png"` and `["data"] ?? ""`: read both groups through one parser beside `DATA_URL_RE` that refuses a missing group.
- `packages/inference/src/contract/chat.ts:120` `AUDIO_FORMATS`: key it by an `as const` tuple of the carried audio types, make `isCarriedAudio` (`roles/attachment-fit.ts:33`) a type predicate, and type the lookup at `backends/openai-compat/body.ts:112` so it cannot yield `undefined`.

## Why

Standard 8 of the inference law spells a key or format once, and standard 9 refuses a silent default. Today the image bytes path invents a media type on a parser change, and an audio type the table lacks sends no `format`.

## Done when

Each media type and the data URL format have one writer and one reader home. The image block refuses a data URL without both groups. The audio format lookup is total over its key union.

## Evidence

Filled at landing: what ran and where its output is.
