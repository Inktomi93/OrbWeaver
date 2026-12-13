// @subject packages/server/src/domain/rpg/snapshot-edit.ts
// @subject packages/server/src/domain/rpg/persistence/sheets.ts
// @subject packages/server/src/domain/rpg/persistence/claimed-game.ts
// D166: an rpg room write takes the claim and a hand write takes chat's admission, so neither runs before its claim and
// rpg cannot claim with a room id it named itself.
import type { RoomAdmission, RoomClaim, RpgUserCommitOp } from "@orb/contracts/chat";
import type { ChatId } from "@orb/kit/ids";
import { expectTypeOf, test } from "vitest";
import type { RpgAuthorized } from "#server/domain/rpg/contract/service.ts";
import type { mintLiteGame } from "#server/domain/rpg/game-mint.ts";
import type { insertCheckpoint } from "#server/domain/rpg/persistence/checkpoints.ts";
import type { updateGame } from "#server/domain/rpg/persistence/games.ts";
import type { deleteJournalEntry, insertJournalEntry, updateJournalEntry } from "#server/domain/rpg/persistence/journal.ts";
import type { upsertSheet } from "#server/domain/rpg/persistence/sheets.ts";
import type {
  commitSnapshotForVariant,
  updateSnapshotState,
  writeHandSnapshot,
  writeStagedSnapshotAndJournal,
} from "#server/domain/rpg/persistence/snapshots.ts";
import type { recordTurnToolCalls } from "#server/domain/rpg/persistence/turn-tool-calls.ts";
import type { writeHandState } from "#server/domain/rpg/snapshot-edit.ts";

declare const chatId: ChatId;
declare const authorized: RpgAuthorized;

test("the rpg gate hands on chat's admission, and the hand door spends it", () => {
  expectTypeOf<RpgAuthorized["admission"]>().toEqualTypeOf<RoomAdmission>();
  expectTypeOf<Parameters<typeof writeHandState>[1]>().toEqualTypeOf<Pick<RpgAuthorized, "game" | "admission">>();
  // @ts-expect-error A game with a bare room id in place of the admission cannot reach the hand door's claim.
  const unadmitted: Parameters<typeof writeHandState>[1] = { game: authorized.game, admission: chatId };
  expectTypeOf(unadmitted).toBeObject();
});

test("the rpg persistence doors take the claim", () => {
  expectTypeOf<Parameters<typeof upsertSheet>[1]>().toEqualTypeOf<RoomClaim>();
  expectTypeOf<Parameters<typeof insertJournalEntry>[1]>().toEqualTypeOf<RoomClaim>();
  expectTypeOf<Parameters<typeof updateJournalEntry>[1]>().toEqualTypeOf<RoomClaim>();
  expectTypeOf<Parameters<typeof deleteJournalEntry>[1]>().toEqualTypeOf<RoomClaim>();
  expectTypeOf<Parameters<typeof updateGame>[1]>().toEqualTypeOf<RoomClaim>();
  expectTypeOf<Parameters<typeof insertCheckpoint>[1]>().toEqualTypeOf<RoomClaim>();
  expectTypeOf<Parameters<typeof writeHandSnapshot>[1]>().toEqualTypeOf<RoomClaim>();
  expectTypeOf<Parameters<typeof updateSnapshotState>[1]>().toEqualTypeOf<RoomClaim>();
  expectTypeOf<Parameters<typeof mintLiteGame>[1]>().toEqualTypeOf<RoomClaim>();
  expectTypeOf<Parameters<typeof writeStagedSnapshotAndJournal>[1]>().toEqualTypeOf<RoomClaim>();
  expectTypeOf<Parameters<typeof recordTurnToolCalls>[1]>().toEqualTypeOf<RoomClaim>();
  expectTypeOf<Parameters<typeof commitSnapshotForVariant>[1]>().toEqualTypeOf<RoomClaim>();
  expectTypeOf<Parameters<RpgUserCommitOp>[0]>().toEqualTypeOf<RoomClaim>();
  // @ts-expect-error The snapshot target names no room: the claim is the snapshot's only room.
  expectTypeOf<Parameters<typeof writeHandSnapshot>[3]["chatId"]>().toBeString();
  // @ts-expect-error An admission proves the gate, not the claim.
  expectTypeOf<RoomAdmission>().toExtend<Parameters<typeof upsertSheet>[1]>();
});
