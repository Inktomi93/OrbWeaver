// The multipart character import response preserves per-card success and failure isolation.
import type { MemberMap } from "@orb/kit/strings";
import { z } from "zod";
import { characterIdSchema } from "#assets";
import { importTextSchema } from "./preview.ts";

const importedCardSchema = z.strictObject({
  filename: z.string().nullable(),
  characterId: characterIdSchema,
  created: z.boolean(),
  /** The card's name, clipped: the held character's current name, else the written character's. */
  name: importTextSchema,
  notes: z.array(z.string()).readonly().optional(),
  /** The book references the card carried that named no book this library holds, so they linked nothing. */
  attachedBooksSkipped: z.number().int().nonnegative(),
});
export type ImportedCard = z.infer<typeof importedCardSchema>;

/** The two ways a card is refused for what it holds: the bytes are no card, or the card fails the canonical schema. */
export const CARD_REFUSAL_CODES = ["card_unreadable", "card_invalid"] as const;
/** Each card refusal code by name. */
export const CARD_REFUSAL_CODE = { cardUnreadable: "card_unreadable", cardInvalid: "card_invalid" } as const satisfies MemberMap<
  (typeof CARD_REFUSAL_CODES)[number]
>;

/** Why an import run was refused: a staging owner id that is no safe path segment, a staged upload an update
 *  replaced, a bulk run with no target owner, or a filesystem fault reading a staged profile. */
export const IMPORT_REFUSAL_CODE = {
  infraFailure: "import_infra_failure",
  stagedUploadOutdated: "staged_upload_outdated",
  stagingOwnerUnsafe: "staging_owner_unsafe",
  targetRequired: "import_target_required",
} as const;

/** Why a card failed. A refusal for what the card holds carries its code; any other fault in the import is `failed`. */
export const FAILED_CARD_REASONS = [...CARD_REFUSAL_CODES, "failed"] as const;
export type FailedCardReason = (typeof FAILED_CARD_REASONS)[number];

const failedCardSchema = z.strictObject({
  filename: z.string().nullable(),
  /** What a client keys its sentence on. */
  reason: z.enum(FAILED_CARD_REASONS),
  /** The server's own sentence, for the log; a client never shows it. */
  error: z.string(),
});
export type FailedCard = z.infer<typeof failedCardSchema>;

/** The successful batch response, including isolated failures and byte-identical reimports. */
export const cardImportResultSchema = z.strictObject({
  imported: z.array(importedCardSchema).readonly(),
  failed: z.array(failedCardSchema).readonly(),
});
export type CardImportResult = z.infer<typeof cardImportResultSchema>;
