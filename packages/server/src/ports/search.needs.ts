import type { ViewerVisibility } from "@orb/contracts/chat";
import type { DocumentSearchScope } from "@orb/contracts/search";
import type { ChatId, DocumentId, UserId } from "@orb/kit/ids";

/** THE cross-domain viewer-visibility op (the D-ledger read-visibility entry). Any NON-chat domain that must
 *  decide "may this human see this chat's CONTENT" consumes this — never a membership read of its own, and
 *  never a second clamp home (a mirrored floor computation in another domain is the defect class the plugin
 *  fan-out already demonstrated).
 *
 *  `null` = NOT a present member (or no such chat — one leak-free answer, the `GetMembership` posture). `null`
 *  is the sentinel precisely BECAUSE the alternative (`{ member: false, historyFloorSeq: 0 }`) reads as
 *  "no floor in force" to a caller that forgets to test membership first: a floor of 0 means UNCLAMPED, so a
 *  non-member would inherit the widest possible visibility on the exact code path where the check was
 *  skipped. `null` fails CLOSED under `?.` / `if (v === null)` and cannot be misread as a permissive floor.
 *
 *  STANDALONE + principal-free (the `GetMembership`/`ExtractQuiet` precedent — the consumer's own authority
 *  gate runs around it) and compose-wired: `userId` is the VIEWER whose visibility is being resolved and MUST
 *  be a server-resolved identity, never a caller-supplied one (the injected-op caller-gate rule — an op whose
 *  params drop the caller is a latent cross-tenant hole). */
export type ResolveViewerVisibility = (chatId: ChatId, userId: UserId) => Promise<ViewerVisibility | null>;

/** The databank scope-junction resolver, injected into search at the composition root. The union SQL has one
 *  home in the databank domain, so search never re-implements it. */
export type ResolveActiveDocumentIdsOp = (scope: DocumentSearchScope) => Promise<readonly DocumentId[]>;
