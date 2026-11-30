// verbs: createBuddyBackup — the buddy's half of an account backup (D362). Export writes one `agent` part and one
// `session` part per session for an account that hatched, and nothing for one that did not. Import restores a part
// into the account that made it and into no other.
//
// SECURITY: every check that decides whether and whose rows these are runs before any write, the principal's mint
// included, so a refused part leaves no hatched buddy behind. A part names its maker by id and by login identity, and
// sessions decides whether that is the restoring account (`matchRecordedAccount`: the id first, then the identity, so
// the same person's backup restores on a rebuilt box where account ids are new). A part made by another account is
// refused by name, before the instance switch or the principal is touched. While the instance switch is off nothing is
// written, as a hatch writes nothing. A session part's structure and the ids it names are checked next; a file naming a
// row another account holds is refused whole. Only then is the principal minted with its companion, the way a hatch
// mints it, and rows are written under it, never under an id the file names, so the orphan sweep keeps them and no
// restored row can name an owner or an agent other than the restoring account's. A file never carries or installs a
// grant: the file is unsigned, and grants are the user's approval on this box (D60, D362).
//
// The companion a part carries is written only by the mint that hatches, so a held buddy keeps its own. Its made-your-own
// pet sheet is worn only when the restoring account owns that image (the hatch form's check); any other id falls back to
// the default pet, so no file can point a buddy at another user's asset. The packed hatch sheets the part lists follow the
// same rule: only a sheet on the restoring account's own asset joins its drawings. A draft passes its kind's own parse under the
// restoring account's role, as the draft door parses it, before anything is written; review and approval parse it and
// read its grant again. The chat record restores only into an empty chat area, whole. A fact passes the extraction's
// secret redaction again, because the file is outside input, and keeps the consent the file records; a fact the owner
// holds is never touched. A session's memory calls restore only with the session they belong to.

import type { BuddyPet } from "@orb/contracts/buddy";
import { BUDDY_PERSONALITY_MAX, BUDDY_PET_DEFAULT, BUDDY_PROPOSAL_DEFS, BUDDY_SESSION_NAME_MAX } from "@orb/contracts/buddy";
import type { PortableFile, PortableImportOutcome } from "@orb/contracts/portability";
import { BUDDY_SCHEMA_KIND } from "@orb/contracts/portability";
import type { RecordedAccountRefusal } from "@orb/contracts/session";
import { buddyDatabaseForOwner, databaseForOwner } from "@orb/db/wiring-owner";
import type { UserId } from "@orb/kit/ids";
import type { PortableBuddyAgent, PortableBuddyCompanion, PortableBuddySession } from "#primitives/serde/buddy";
import { buildBuddyPart, parseBuddyPart } from "#primitives/serde/buddy";
import { portableParseError } from "#primitives/serde/lib";
import { BUDDY_MESSAGES, BUDDY_OP_CODES } from "../contract/errors.ts";
import type { BuddyPortabilityInput, BuddyPortabilityService } from "../contract/portability.ts";
import { insertCompanion, insertRestoredCompanion, selectCompanion } from "../persistence/companion.ts";
import { insertDrawnSheets, selectDrawnSheets } from "../persistence/hatch.ts";
import { isReadableLoopEntryBody } from "../persistence/loop.ts";
import {
  holdsChatEntries,
  insertOwnerRows,
  insertSessionPart,
  restoreAgentBackup,
  selectAgentBackup,
  selectBlobRows,
  selectBranchNames,
  selectBranchRows,
  selectHeldDraftIds,
  selectHeldIds,
  selectHeldMemoryIds,
  selectOwnerRows,
  selectSessionRecord,
  selectSnapshotRows,
} from "../persistence/portability.ts";
import { selectSnapshotGraph } from "../persistence/workspace.ts";
import { hatchedCompanion } from "../substrate/companion.ts";
import { redactedFact } from "../substrate/memory.ts";
import { petSheetRefusal } from "../substrate/pet-sheet.ts";
import { agentPartRefusal, sessionPartRefusal, snapshotClosure } from "../substrate/portability.ts";
import { humanReach } from "../substrate/proposals.ts";
import { reactionLine } from "../substrate/reactions.ts";
import { soulLine } from "../substrate/soul.ts";

const AGENT_FILE = "agent.json";
const SESSION_FILE_PREFIX = "session-";
const SESSION_FILE_SUFFIX = ".json";
const RESTORED_SUFFIX = " (restored";
const NOT_ENABLED = "only an enabled account can hold a familiar";
const ONLY_ITS_MAKER = "and a familiar restores only into the account that made it";
const FOREIGN_ROWS = "it names rows that belong to another account";

const FOREIGN_OWNER_TEXT: Record<RecordedAccountRefusal, string> = {
  "id-held": `this familiar was backed up by another account on this server, ${ONLY_ITS_MAKER}`,
  "no-identity": `this familiar was backed up by another account, and its file is too old to name the account's sign-in, ${ONLY_ITS_MAKER}`,
  "made-by-sso-account": `this familiar was backed up by an account that signs in through single sign-on, and this account signs in with a username, ${ONLY_ITS_MAKER}`,
  "made-by-local-account": `this familiar was backed up by an account that signs in with a username, and this account signs in through single sign-on, ${ONLY_ITS_MAKER}`,
  "other-issuer": `this familiar was backed up by an account from another identity provider, ${ONLY_ITS_MAKER}`,
  "issuer-unknown": `no identity provider verified this account's single sign-on identity, so this server cannot tell whether this familiar's single sign-on account is yours, ${ONLY_ITS_MAKER}`,
  "other-identity": `this familiar was backed up by an account that signs in as someone else, ${ONLY_ITS_MAKER}`,
};

function refused(code: string, text: string, filename: string): PortableImportOutcome {
  return { ok: false, error: `${code}: ${text} (${filename})` };
}

/** The first of `name`, `name (restored)`, `name (restored 2)` and so on that the owner does not use, within the name limit. */
function freeSessionName(carried: string, taken: ReadonlySet<string>): string {
  // The file is untrusted, so a name past the limit is clipped to it here.
  const name = carried.slice(0, BUDDY_SESSION_NAME_MAX);
  if (!taken.has(name)) {
    return name;
  }
  for (let attempt = 1; ; attempt += 1) {
    const suffix = `${RESTORED_SUFFIX}${attempt === 1 ? "" : ` ${String(attempt)}`})`;
    const candidate = `${name.slice(0, BUDDY_SESSION_NAME_MAX - suffix.length)}${suffix}`;
    if (!taken.has(candidate)) {
      return candidate;
    }
  }
}

// SECURITY: a backup file is outside input, so each fact passes the same redaction an extraction's fact does before it
// is written, and one left with nothing but the marker is dropped. Its consent rides as it was: a waiting fact stays
// waiting, so recall never reads a fact its user did not keep.
function restoredFacts(memories: PortableBuddyAgent["memories"]): PortableBuddyAgent["memories"] {
  return memories.flatMap((memory) => {
    const redacted = redactedFact(memory);
    return redacted === null ? [] : [{ ...memory, text: redacted.text }];
  });
}

// A body a later read would refuse is not restored: `selectLoopEntries` and `selectChatEntries` fail loudly on one.
function unreadableEntryRefusal(entries: PortableBuddySession["entries"], what: string): string | undefined {
  const unreadable = entries.find((entry) => !isReadableLoopEntryBody(entry.body));
  return unreadable === undefined ? undefined : `${what} ${String(unreadable.seq)} is not a record this version reads`;
}

export function createBuddyBackup(input: BuddyPortabilityInput): BuddyPortabilityService {
  const db = databaseForOwner(input.db);
  const buddyDb = buddyDatabaseForOwner(input.buddyDb);

  async function* exportAll(ownerId: UserId): AsyncIterable<PortableFile> {
    const agentUserId = await input.findAgentPrincipal(ownerId);
    const ownerIdentity = await input.loadLoginIdentity(ownerId);
    if (agentUserId === null || ownerIdentity === null) {
      return;
    }
    const owner = { ownerUserId: ownerId, agentUserId };
    const companion = (await selectCompanion(db, agentUserId)) ?? null;
    yield {
      filename: AGENT_FILE,
      bytes: buildBuddyPart({
        part: "agent",
        ...owner,
        ownerIdentity,
        companion,
        ...(await selectAgentBackup(db, agentUserId)),
        drawnSheets: await selectDrawnSheets(db, ownerId),
        ...(await selectOwnerRows(buddyDb, ownerId)),
      }),
    };
    const graph = await selectSnapshotGraph(buddyDb, ownerId);
    for (const branch of await selectBranchRows(buddyDb, ownerId)) {
      const roots = branch.installedSnapshotId === null ? [branch.headSnapshotId] : [branch.headSnapshotId, branch.installedSnapshotId];
      const snapshots = await selectSnapshotRows(
        buddyDb,
        owner,
        snapshotClosure(graph, roots).map((node) => node.id),
      );
      const hashes = [...new Set(snapshots.flatMap((snapshot) => Object.values(snapshot.files)))];
      const part = {
        part: "session" as const,
        ...owner,
        ownerIdentity,
        companion,
        branch,
        snapshots,
        blobs: await selectBlobRows(buddyDb, ownerId, hashes),
        ...(await selectSessionRecord(buddyDb, ownerId, branch.id)),
      };
      yield { filename: `${SESSION_FILE_PREFIX}${branch.id}${SESSION_FILE_SUFFIX}`, bytes: buildBuddyPart(part) };
    }
  }

  async function importFile(ownerId: UserId, file: PortableFile): Promise<PortableImportOutcome> {
    const parsed = parseBuddyPart(file.bytes);
    if (!parsed.ok) {
      return { ok: false, error: `${portableParseError(BUDDY_SCHEMA_KIND, parsed.reason)} (${file.filename})` };
    }
    const part = parsed.value;
    const maker = await input.matchRecordedAccount(ownerId, { userId: part.ownerUserId, identity: part.ownerIdentity });
    if (!maker.match) {
      return refused(BUDDY_OP_CODES.backupForeignOwner, FOREIGN_OWNER_TEXT[maker.refusal], file.filename);
    }
    if (!input.getEffectiveConfig().buddyEnabled) {
      return refused(BUDDY_OP_CODES.disabled, `${BUDDY_MESSAGES.instanceOff}, so nothing of it was restored`, file.filename);
    }
    return part.part === "agent" ? await restoreAgent(ownerId, part, file.filename) : await restoreSession(ownerId, part, file.filename);
  }

  // The personality line a restored companion keeps: model text from a file, so it passes the soul's own cleaning again.
  // A part from before souls carries none, and the voice reads the canned line for its temperament.
  function restoredPersonality(personality: string | null | undefined): string | null {
    const line = personality === undefined || personality === null ? "" : soulLine(personality, BUDDY_PERSONALITY_MAX);
    return line === "" ? null : line;
  }

  // The pet a restored companion wears: a made-your-own sheet only when the restoring account owns that asset and it is the
  // pose grid's size, so a file can never dress a buddy in another user's image or in a sheet that plays broken frames; any
  // other sheet falls back to the default pet.
  async function restoredPet(ownerId: UserId, pet: BuddyPet | null): Promise<BuddyPet> {
    if (pet === null || (await petSheetRefusal(input, await input.resolvePrincipal(ownerId), pet)) !== null) {
      return BUDDY_PET_DEFAULT;
    }
    return pet;
  }

  // The packed sheets a restore lists: only those on an asset the restoring account owns, by the pet's own rule, so a file
  // can never add another user's image to the drawings. A listed sheet grants nothing; wearing one is still the user's pick.
  async function ownedSheets(ownerId: UserId, sheets: PortableBuddyAgent["drawnSheets"]): Promise<PortableBuddyAgent["drawnSheets"]> {
    const owned = await Promise.all(sheets.map((sheet) => input.ownsImageAsset(ownerId, sheet.assetId)));
    return sheets.filter((_sheet, index) => owned[index] === true);
  }

  // The principal and its companion: the one the part carries, else the default an empty hatch form writes. A held
  // buddy stays as it is, and `hatched` says whether this call made it. `null` for an account that cannot hold a buddy.
  // Runs only after every refusal a part can draw.
  async function hatchFor(
    ownerId: UserId,
    companion: PortableBuddyCompanion | null,
  ): Promise<{ readonly agentUserId: UserId; readonly hatched: boolean } | null> {
    const restored =
      companion === null ? null : { ...companion, personality: restoredPersonality(companion.personality), pet: await restoredPet(ownerId, companion.pet) };
    const held = await input.findAgentPrincipal(ownerId);
    const agentUserId = await input.provisionAgentPrincipal(ownerId);
    if (agentUserId === null) {
      return null;
    }
    if (restored === null) {
      await insertCompanion(db, { agentUserId, ...hatchedCompanion({}), at: input.now() });
    } else {
      await insertRestoredCompanion(db, agentUserId, restored);
    }
    return { agentUserId, hatched: held === null };
  }

  // Why a draft the part carries would not pass its kind's parse for the restoring account, as the draft door parses it.
  async function draftRefusal(ownerId: UserId, part: PortableBuddyAgent): Promise<string | undefined> {
    if (part.drafts.length === 0) {
      return undefined;
    }
    const reach = humanReach(input, await input.resolvePrincipal(ownerId));
    for (const draft of part.drafts) {
      const parsed = BUDDY_PROPOSAL_DEFS[draft.kind].parse(draft.id, draft.value, reach);
      if (!parsed.ok) {
        return parsed.issues.join("; ");
      }
    }
    return undefined;
  }

  async function restoreAgent(ownerId: UserId, part: PortableBuddyAgent, filename: string): Promise<PortableImportOutcome> {
    const refusal = agentPartRefusal(part) ?? unreadableEntryRefusal(part.chatEntries, "chat entry") ?? (await draftRefusal(ownerId, part));
    if (refusal !== undefined) {
      return refused(BUDDY_OP_CODES.backupRefused, refusal, filename);
    }
    const heldDrafts = await selectHeldDraftIds(
      buddyDb,
      ownerId,
      part.drafts.map((draft) => draft.id),
    );
    const heldMemories = await selectHeldMemoryIds(
      buddyDb,
      ownerId,
      part.memories.map((memory) => memory.id),
    );
    if (heldDrafts.foreign.length > 0 || heldMemories.foreign.length > 0) {
      return refused(BUDDY_OP_CODES.backupRefused, FOREIGN_ROWS, filename);
    }
    const buddy = await hatchFor(ownerId, part.companion);
    if (buddy === null) {
      return refused(BUDDY_OP_CODES.backupRefused, NOT_ENABLED, filename);
    }
    // A backup file is not trusted: its reaction lines pass the cleaning a fresh line gets, and one that cleans to nothing is dropped.
    const reactions = part.reactions.flatMap((reaction) => {
      const line = reactionLine(reaction.line, reaction.source);
      return line === "" ? [] : [{ ...reaction, line }];
    });
    const sized = await restoreAgentBackup(db, buddy.agentUserId, { contextTokens: part.contextTokens, reactions });
    const sheets = await insertDrawnSheets(db, ownerId, await ownedSheets(ownerId, part.drawnSheets));
    // The chat record restores whole or not at all: entries interleaved by `seq` with a held record would be neither.
    const rows = {
      drafts: part.drafts.filter((draft) => !heldDrafts.mine.has(draft.id)),
      chatEntries: (await holdsChatEntries(buddyDb, ownerId)) ? [] : part.chatEntries,
      memories: restoredFacts(part.memories.filter((memory) => !heldMemories.mine.has(memory.id))),
    };
    await insertOwnerRows(buddyDb, { ownerUserId: ownerId, agentUserId: buddy.agentUserId }, rows);
    return {
      ok: true,
      created: buddy.hatched || sized || sheets > 0 || rows.drafts.length > 0 || rows.chatEntries.length > 0 || rows.memories.length > 0,
    };
  }

  async function restoreSession(ownerId: UserId, part: PortableBuddySession, filename: string): Promise<PortableImportOutcome> {
    const refusal = sessionPartRefusal(part) ?? unreadableEntryRefusal(part.entries, "loop entry");
    if (refusal !== undefined) {
      return refused(BUDDY_OP_CODES.backupRefused, refusal, filename);
    }
    const held = await selectHeldIds(buddyDb, ownerId, part);
    if (held.foreign.length > 0) {
      return refused(BUDDY_OP_CODES.backupRefused, FOREIGN_ROWS, filename);
    }
    const buddy = await hatchFor(ownerId, part.companion);
    if (buddy === null) {
      return refused(BUDDY_OP_CODES.backupRefused, NOT_ENABLED, filename);
    }
    if (held.branch) {
      return { ok: true, created: false };
    }
    const name = freeSessionName(part.branch.name, await selectBranchNames(buddyDb, ownerId));
    await insertSessionPart(buddyDb, { ownerUserId: ownerId, agentUserId: buddy.agentUserId }, part, { held, name });
    return { ok: true, created: true };
  }

  return { exportAll, importFile };
}
