// verbs: createBuddyBackup — the buddy's half of an account backup (D362). Export writes one `agent` part and one
// `session` part per session for an account that hatched, and nothing for one that did not. Import restores a part
// into the account that made it and into no other.
//
// SECURITY: every check that decides whether and whose rows these are runs before any write, the principal's mint
// included, so a refused part leaves no hatched buddy behind. So does every read a write needs. A restore writes across
// both databases, which share no transaction, so a write that fails after the mint takes a buddy this restore hatched
// back with it, the delete verb's way: the principal first, then its workspace rows. A buddy the account already held
// stays, with whatever rows landed before the failure, since a restore only adds rows. A part is read at the restore
// time, so a stamp past it refuses the part. A part names its maker by id and by login identity, and
// sessions decides whether that is the restoring account (`matchRecordedAccount`: the id first, then the identity, so
// the same person's backup restores on a rebuilt box where account ids are new). A part made by another account is
// refused by name, before the instance switch or the principal is touched. While the instance switch is off nothing is
// written, as a hatch writes nothing. A session part's structure and the ids it names are checked next; a file naming a
// row another account holds is refused whole, and a session the restore would take past one of the account's
// `BUDDY_WORKSPACE_CAPS` is refused by name. Only then is the principal minted with its companion, the way a hatch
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
// secret redaction again, because the file is outside input, and keeps the consent the file records only when the part
// names the buddy the account holds by its id; a fact the owner holds is never touched. A session's memory calls
// restore only with the session they belong to.

import type { BuddyPet } from "@orb/contracts/buddy";
import { BUDDY_PERSONALITY_MAX, BUDDY_PET_DEFAULT, BUDDY_PROPOSAL_DEFS, BUDDY_SESSION_NAME_MAX } from "@orb/contracts/buddy";
import type { PortableFile, PortableImportOutcome } from "@orb/contracts/portability";
import { BUDDY_SCHEMA_KIND } from "@orb/contracts/portability";
import type { RecordedAccountRefusal } from "@orb/contracts/session";
import { buddyDatabaseForOwner, databaseForOwner } from "@orb/db/wiring-owner";
import type { UserId } from "@orb/kit/ids";
import type { PortableBuddyAgent, PortableBuddyCompanion, PortableBuddySession } from "#primitives/serde/buddy";
import { buildBuddyPart, fitBuddyPart, parseBuddyPart } from "#primitives/serde/buddy";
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
  sessionPartAddition,
} from "../persistence/portability.ts";
import { purgeWorkspaceRows, selectSnapshotGraph, workspaceCapPassed } from "../persistence/workspace.ts";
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

// A part's companion after the restore cleaned it: its pet is one the restoring account may wear.
type RestoredCompanion = PortableBuddyCompanion & { readonly personality: string | null; readonly pet: BuddyPet };

// The principal a restore writes under, and whether the restore minted it.
interface RestoreTarget {
  readonly agentUserId: UserId;
  readonly hatched: boolean;
}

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
// is written, and one left with nothing but the marker is dropped. A kept fact is read into every build prompt, and the
// file is unsigned, so a fact keeps the consent the file records only when `keepConsent` says the part names the buddy
// the account holds by its id; every other fact arrives waiting for its user, and recall never reads it until they
// keep it (D362).
function restoredFacts(memories: PortableBuddyAgent["memories"], keepConsent: boolean): PortableBuddyAgent["memories"] {
  return memories.flatMap((memory) => {
    const redacted = redactedFact(memory);
    return redacted === null ? [] : [{ ...memory, text: redacted.text, keptAt: keepConsent ? memory.keptAt : null }];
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

  // A part may carry at most the serde's named caps; `fitBuddyPart` trims every array to them, so a box that holds
  // more than a file may carry still writes a part its own restore accepts.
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
      bytes: buildBuddyPart(
        fitBuddyPart({
          part: "agent",
          ...owner,
          ownerIdentity,
          companion,
          ...(await selectAgentBackup(db, agentUserId)),
          drawnSheets: await selectDrawnSheets(db, ownerId),
          ...(await selectOwnerRows(buddyDb, ownerId)),
        }),
      ),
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
      yield { filename: `${SESSION_FILE_PREFIX}${branch.id}${SESSION_FILE_SUFFIX}`, bytes: buildBuddyPart(fitBuddyPart(part)) };
    }
  }

  async function importFile(ownerId: UserId, file: PortableFile): Promise<PortableImportOutcome> {
    const parsed = parseBuddyPart(file.bytes, input.now());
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

  // The companion a part's restore writes, cleaned: `null` for a part that carries none, which takes the default an
  // empty hatch form writes.
  async function restoredCompanion(ownerId: UserId, companion: PortableBuddyCompanion | null): Promise<RestoredCompanion | null> {
    return companion === null
      ? null
      : { ...companion, personality: restoredPersonality(companion.personality), pet: await restoredPet(ownerId, companion.pet) };
  }

  // The principal: the one the account holds, else one minted now, and whether this call minted it. `null` for an
  // account that cannot hold a buddy. Runs only after every refusal a part can draw and every read its writes need.
  async function principalFor(ownerId: UserId): Promise<RestoreTarget | null> {
    const held = await input.findAgentPrincipal(ownerId);
    const agentUserId = await input.provisionAgentPrincipal(ownerId);
    return agentUserId === null ? null : { agentUserId, hatched: held === null };
  }

  // Run a restore's writes under `target`. A write that fails takes a buddy this restore hatched back with it, so a
  // failed restore leaves no buddy behind: the principal goes first, with its companion, reactions and settings by the
  // cascade, then the workspace rows written under it, as the delete verb orders them.
  async function writingUnder(
    ownerId: UserId,
    target: RestoreTarget,
    companion: RestoredCompanion | null,
    write: () => Promise<PortableImportOutcome>,
  ): Promise<PortableImportOutcome> {
    try {
      // A held buddy keeps the companion it has: both writes leave an existing row as it is.
      if (companion === null) {
        await insertCompanion(db, { agentUserId: target.agentUserId, ...hatchedCompanion({}), at: input.now() });
      } else {
        await insertRestoredCompanion(db, target.agentUserId, companion);
      }
      return await write();
    } catch (err) {
      if (target.hatched) {
        await input.deleteAgentPrincipal(ownerId);
        await purgeWorkspaceRows(buddyDb, { ownerUserId: ownerId, agentUserId: target.agentUserId });
      }
      throw err;
    }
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
    const companion = await restoredCompanion(ownerId, part.companion);
    const sheets = await ownedSheets(ownerId, part.drawnSheets);
    // The chat record restores whole or not at all: entries interleaved by `seq` with a held record would be neither.
    const chatEntries = (await holdsChatEntries(buddyDb, ownerId)) ? [] : part.chatEntries;
    const target = await principalFor(ownerId);
    if (target === null) {
      return refused(BUDDY_OP_CODES.backupRefused, NOT_ENABLED, filename);
    }
    // A buddy minted by this restore has a new id, so only a part made under the buddy the account still holds matches.
    const keepConsent = !target.hatched && target.agentUserId === part.agentUserId;
    // A backup file is not trusted: its reaction lines pass the cleaning a fresh line gets, and one that cleans to nothing is dropped.
    const reactions = part.reactions.flatMap((reaction) => {
      const line = reactionLine(reaction.line, reaction.source);
      return line === "" ? [] : [{ ...reaction, line }];
    });
    const rows = {
      drafts: part.drafts.filter((draft) => !heldDrafts.mine.has(draft.id)),
      chatEntries,
      memories: restoredFacts(
        part.memories.filter((memory) => !heldMemories.mine.has(memory.id)),
        keepConsent,
      ),
    };
    return await writingUnder(ownerId, target, companion, async () => {
      await insertOwnerRows(buddyDb, { ownerUserId: ownerId, agentUserId: target.agentUserId }, rows);
      const sized = await restoreAgentBackup(db, target.agentUserId, { contextTokens: part.contextTokens, reactions });
      // Last: the sheets key on the user, so no undo could tell a listing this restore added from one the user drew.
      // Listed oldest first, so each keeps the place it was made in when the drawings are renumbered.
      const listed = await insertDrawnSheets(db, ownerId, sheets.toReversed());
      return {
        ok: true,
        created: target.hatched || sized || listed > 0 || rows.drafts.length > 0 || rows.chatEntries.length > 0 || rows.memories.length > 0,
      };
    });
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
    const companion = await restoredCompanion(ownerId, part.companion);
    const name = held.branch ? null : freeSessionName(part.branch.name, await selectBranchNames(buddyDb, ownerId));
    const full = name === null ? undefined : await workspaceCapPassed(buddyDb, ownerId, sessionPartAddition(part, held));
    if (full !== undefined) {
      return refused(BUDDY_OP_CODES.workspaceFull, full.message, filename);
    }
    const target = await principalFor(ownerId);
    if (target === null) {
      return refused(BUDDY_OP_CODES.backupRefused, NOT_ENABLED, filename);
    }
    return await writingUnder(ownerId, target, companion, async () => {
      if (name === null) {
        return { ok: true, created: false };
      }
      await insertSessionPart(buddyDb, { ownerUserId: ownerId, agentUserId: target.agentUserId }, part, { held, name });
      return { ok: true, created: true };
    });
  }

  return { exportAll, importFile };
}
