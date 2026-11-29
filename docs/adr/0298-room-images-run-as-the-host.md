---
kind: adr
status: active
updated: 2026-11-29
---

# A picture made in a room runs as the room host

## Context

D204 homes the imagery prompt templates per user and keys every imagery concern on the caller. In a shared room every text turn runs as the host: `resolveTurnIdentity` (`packages/server/src/domain/chat/engine/turn-identity.ts`) freezes the host as funder and run-as principal. The owner ruled that the host funds and styles room pictures too, so a room follows one rule and a member without an image connection can still make a picture there.

## Decision

A picture or prompt preview requested in a room runs as the room host. Chat's `resolveRoomRunAs` (`packages/server/src/domain/chat/verbs/imagery-room-access.ts`) is the one seat check for both doors. imagery calls it for every `room: true` picture (`runAsFor` in `packages/server/src/domain/imagery/verbs/generate-picture.ts`) and for every preview (`packages/server/src/domain/imagery/verbs/extract-prompt.ts`). Chat's picture op and the model's `generate_image` tool send `room: true`. The tool passes the human who started the turn as the caller (`packages/server/src/domain/imagery/tool/index.ts`), so the check decides as it would for that person's own request. The turn's host principal is the caller only when the host started the turn. The check refuses in this order, before any host read, card read or spend:

1. A caller the room does not admit gets not-found.
2. A room with no consenting host gets not-found.
3. The host runs as itself. It may name any character it owns, seated or not, because the card read is owner-checked.
4. A member's named subject must be a present character seat of the room. Any other id gets the same not-found, whoever owns it.
5. With the host's member-pictures switch off, a member's named subject and every member portrait refuse with `member_character_pictures_off`. A portrait that names no one still portrays the room's first character, so the switch covers it. The portrait modes are `isPortraitMode` in `packages/contracts/src/imagery/index.ts`. Scene, background and free pictures run as the host whatever the switch says. A member's picture made while the switch is off joins no host character's gallery.

The switch is `ChatMetadata.memberCharacterPictures`, set by the host through `chat.setMemberCharacterPictures`. It is on when absent. A stored value that does not parse reads as off. The seat check runs before the switch, so a forged id gets not-found whatever the switch says.

The run-as principal supplies the image connection, the extraction templates and caption instructions, the negative-prompt base, the Utility connection and caption sampling preset, the generation owner, the asset store, the spend, the reuse lookup and the gallery placement. The caller stays the message author and the viewer whose visibility gate and history floor clamp the extraction, and on a tool call that caller is the turn's starter. The subject card and avatar are read as the run-as principal, because `character.get` is owner-only and the seat check has already limited a member's subject to a seat of the room. The extraction's `{{char}}` card is read as the host only for a character the room seats; any other subject is read as the funder (`packages/server/src/domain/chat/verbs/extract-quiet.ts`).

A member's reuse lookup searches only the host's pictures made in this room, and only those made at or after the member's history floor opens. For a floored member that is their latest join; a member with full visibility reuses any of the room's pictures. The host's own call searches every chat it owns (`findReusableGeneration` in `packages/server/src/domain/imagery/persistence/queries.ts`).

The picture is a `generated` asset the host owns. Its `generated-post` link in `message_assets` places it in the room, and a present member renders it through the room asset gate: a link in that chat, the owner present and enabled, and the viewer present. The owner side reads the room's consent set, `presentAndEnabledHumanUserIdsOf` in `packages/server/src/domain/chat/substrate/participants-humans.ts`, and the model's picture resolver in `packages/server/src/domain/chat/verbs/resolve-media-ref.ts` reads the same set (`createLoadChatAssetRefs` and `createLoadCoParticipantOwner` in `packages/server/src/domain/chat/verbs/load-chat-asset-refs.ts` and `packages/server/src/domain/chat/verbs/load-co-participant-owner.ts`). The member does not own it, so owned-asset reads refuse it: `assets.resolveBlobRefs`, `imagery.readProvenance` and an `imagery.editImage` source. It joins the gallery of the named subject, else the room's first character, when the host owns that character and the check admits a gallery (`RoomRunAs.mayJoinGallery`, false for a member while the switch is off), unless the request sends `gallery: false`.

A chat turn offers the model's `generate_image` tool only while the host's `ChatMetadata.modelPictures` toggle is on, set through `chat.setModelPictures`. It is off when absent, because every call spends the host's image connection. The toggle is the funding host's own consent, so it does not pass to a new funder: accepting a host handoff clears it, and a fork starts with it off. imagery's teaching contribution attaches the tool (`packages/server/src/domain/imagery/teaching-contribution.ts`) only on a turn that writes a reply. The composer fill writes no reply, so it is never offered the tool. The pictures a tool call makes join the turn's reply: the tool hands them to the turn through `attachReplyPictures`, and the engine splices them after the reply's prose and links them `inline-reply` with the model's own inline pictures (`absorbInlineReplyImages` in `packages/server/src/domain/chat/engine/engine.ts`). `attachReplyPictures` takes only `HostOwnedAssetId`, which only a room call of `generatePicture` mints, so the reply links only pictures the turn's host owns, and members render them through the room asset gate above. A host handoff settles the turn first (D332), so the host a room picture ran as is the turn's host. A refused tool call makes no picture and links nothing; the model reads the refusal's code.

The seat and the switch are read once, when the picture starts. A picture already in flight when the host unseats its subject or turns the switch off completes on the host's account, with its avatar reference. This is accepted: it matches an in-flight turn, and its scale is one picture.

Outside a room nothing changes: `editImage`, a chat-less generation, and the automation and plugin lanes run as their own caller, under D204.

## Consequences

A member with no image connection can make pictures in a host's room, and the host pays the spend and the storage. A host can withhold its characters from members' pictures, a turn a member started included, without closing the room to scene, background and free pictures; those pictures then stay out of the host's galleries. A member cannot edit a room picture or read its provenance. Room pictures render while the host is a present and enabled participant, the same rule as a model's inline reply pictures. When the host lacks an image connection, the refusal names the room host rather than the member.

## Alternatives rejected

Keep the member's connection and ownership: a room would fund text and pictures by different rules, and a member without a key could not imagine. Fund through the host but store under the member: the bytes, the spend and the gallery would split across two principals. Apply the room rule to the automation and plugin lanes too: they carry their own binding actor and caller, which is a separate decision. Let the switch cover named subjects only: a subjectless portrait still portrays the host's first seated character, so the switch would not do what it says.
