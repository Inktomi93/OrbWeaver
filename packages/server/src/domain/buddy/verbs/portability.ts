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

import type { PortableFile, PortableImportOutcome } from "@orb/contracts/portability";
import { BUDDY_SCHEMA_KIND } from "@orb/contracts/portability";
import type { RecordedAccountRefusal } from "@orb/contracts/session";
import { buddyDatabaseForOwner, databaseForOwner } from "@orb/db/wiring-owner";
import type { UserId } from "@orb/kit/ids";
import type { PortableBuddyAgent, PortableBuddySession } from "#primitives/serde/buddy";
import { buildBuddyPart, parseBuddyPart } from "#primitives/serde/buddy";
import { portableParseError } from "#primitives/serde/lib";
import { BUDDY_OP_CODES } from "../contract/errors.ts";
import type { BuddyPortabilityInput, BuddyPortabilityService } from "../contract/portability.ts";
import { BUDDY_SESSION_NAME_MAX } from "../contract/workspace.ts";
import { insertCompanion } from "../persistence/companion.ts";
import { isReadableLoopEntryBody } from "../persistence/loop.ts";
import {
  insertSessionPart,
  restoreAgentBackup,
  selectAgentBackup,
  selectBlobRows,
  selectBranchNames,
  selectBranchRows,
  selectHeldIds,
  selectSessionRecord,
  selectSnapshotRows,
} from "../persistence/portability.ts";
import { selectSnapshotGraph } from "../persistence/workspace.ts";
import { hatchedCompanion } from "../substrate/companion.ts";
import { sessionPartRefusal, snapshotClosure } from "../substrate/portability.ts";

const AGENT_FILE = "agent.json";
const SESSION_FILE_PREFIX = "session-";
const SESSION_FILE_SUFFIX = ".json";
const RESTORED_SUFFIX = " (restored";
const NOT_ENABLED = "only an enabled account can hold a buddy";
const ONLY_ITS_MAKER = "and a buddy restores only into the account that made it";

const FOREIGN_OWNER_TEXT: Record<RecordedAccountRefusal, string> = {
  "id-held": `this buddy was backed up by another account on this server, ${ONLY_ITS_MAKER}`,
  "no-identity": `this buddy was backed up by another account, and its file is too old to name the account's sign-in, ${ONLY_ITS_MAKER}`,
  "made-by-sso-account": `this buddy was backed up by an account that signs in through single sign-on, and this account signs in with a username, ${ONLY_ITS_MAKER}`,
  "made-by-local-account": `this buddy was backed up by an account that signs in with a username, and this account signs in through single sign-on, ${ONLY_ITS_MAKER}`,
  "other-issuer": `this buddy was backed up by an account from another identity provider, ${ONLY_ITS_MAKER}`,
  "issuer-unknown": `no identity provider verified this account's single sign-on identity, so this server cannot tell whether this buddy's single sign-on account is yours, ${ONLY_ITS_MAKER}`,
  "other-identity": `this buddy was backed up by an account that signs in as someone else, ${ONLY_ITS_MAKER}`,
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

// A body a later read would refuse is not restored: `selectLoopEntries` fails loudly on one.
function unreadableEntryRefusal(part: PortableBuddySession): string | undefined {
  const unreadable = part.entries.find((entry) => !isReadableLoopEntryBody(entry.body));
  return unreadable === undefined ? undefined : `loop entry ${String(unreadable.seq)} is not a record this version reads`;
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
    yield { filename: AGENT_FILE, bytes: buildBuddyPart({ part: "agent", ...owner, ownerIdentity, ...(await selectAgentBackup(db, agentUserId)) }) };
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
      return refused(BUDDY_OP_CODES.disabled, "the buddy is turned off on this server, so nothing of it was restored", file.filename);
    }
    return part.part === "agent" ? await restoreAgent(ownerId, part, file.filename) : await restoreSession(ownerId, part, file.filename);
  }

  // The principal and its default companion, as an empty hatch form writes it; a held buddy stays as it is, and
  // `hatched` says whether this call made it. `null` for an account that cannot hold a buddy. Runs only after every
  // refusal a part can draw.
  async function hatchFor(ownerId: UserId): Promise<{ readonly agentUserId: UserId; readonly hatched: boolean } | null> {
    const held = await input.findAgentPrincipal(ownerId);
    const agentUserId = await input.provisionAgentPrincipal(ownerId);
    if (agentUserId === null) {
      return null;
    }
    await insertCompanion(db, { agentUserId, ...hatchedCompanion({}), at: input.now() });
    return { agentUserId, hatched: held === null };
  }

  async function restoreAgent(ownerId: UserId, part: PortableBuddyAgent, filename: string): Promise<PortableImportOutcome> {
    const buddy = await hatchFor(ownerId);
    if (buddy === null) {
      return refused(BUDDY_OP_CODES.backupRefused, NOT_ENABLED, filename);
    }
    const sized = await restoreAgentBackup(db, buddy.agentUserId, part);
    return { ok: true, created: buddy.hatched || sized };
  }

  async function restoreSession(ownerId: UserId, part: PortableBuddySession, filename: string): Promise<PortableImportOutcome> {
    const refusal = sessionPartRefusal(part) ?? unreadableEntryRefusal(part);
    if (refusal !== undefined) {
      return refused(BUDDY_OP_CODES.backupRefused, refusal, filename);
    }
    const held = await selectHeldIds(buddyDb, ownerId, part);
    if (held.foreign.length > 0) {
      return refused(BUDDY_OP_CODES.backupRefused, "it names rows that belong to another account", filename);
    }
    const buddy = await hatchFor(ownerId);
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
