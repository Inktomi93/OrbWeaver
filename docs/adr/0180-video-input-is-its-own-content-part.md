---
kind: adr
status: active
updated: 2026-09-23
---

# Video input is its own content part

## Context

Chat attachments reached models only as images. Users attach video files and animated gifs. The owner wants the model to see the motion, not a single frame.

## Decision

A video attachment is a `file` part of the SDK prompt model (D45) whose media type is `video/*`, beside the `image/*` file part. The model's `video` input modality gates it (`packages/contracts/src/inference/capability/reads.ts`), in the same way `vision` gates images. The media kind is classified once, in `packages/server/src/domain/chat/verbs/resolve-media-ref.ts`: a `video/*` asset is video, an animated `image/gif` is video and is prepared as `video/mp4`, and every other image is an image. The media type the resolver writes is therefore the classification: `mediaKindOf` in `packages/inference/src/contract/chat.ts` reads it, and no wire sniffs bytes again.

## Consequences

Each wire reads the kind off the part's media type. A static gif stays an image.

## Alternatives rejected

A `media: "video"` flag on the image part. A translator that does not read the flag sends video bytes in an image part, and the models that accept video reject that request. Sending the first frame of a gif as an image. The model loses the motion the owner asked for.
