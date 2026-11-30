// The HEAVY-fixture chat seeder. Stands up ONE chat carrying a long, deterministic transcript (N
// alternating user/assistant messages over M characters) so long-transcript / compaction / virtualization
// reviews have the VOLUME the UI cannot produce in a reasonable number of calls (UI-driving seeds honest
// SMALL fixtures; this is the escape hatch for scroll/ordering looks).
//
// It writes through the app's own CANON-SAFE bulk seam — the portability chat descriptor's `importFile`,
// which parses the transcript and delegates to chat's `bulkImportChats` (message SLOT + variant pool +
// selected-pointer + founding roster, one atomic db.batch). NEVER a raw INSERT that would bypass the canon
// invariants (variants / selectedVariantId / roster / the downstream index sweep).
//
// ROSTER: the canon bulk-import path rosters host + ONE primary character per chat (its contract) — so a
// multi-`--characters` run creates/reuses M library cards and the assistant lines round-robin their NAMES in
// the content (a group-flavoured transcript), while the chat's seated roster is host + the primary card.
//
// DEV-ONLY: refuses under NODE_ENV=production unless --force. SHARED-DB CAVEAT: an ALREADY-RUNNING dev stack
// holds its OWN SQLite/WAL connection snapshot — a second writer's committed rows are NOT guaranteed visible
// to that live connection, so a seed run WHILE the stack is up may land in the file yet stay invisible until
// the stack RESTARTS. Either restart after seeding, or point a fresh DATABASE_URL at a scratch file.

import type { Principal } from "@orb/contracts/identity";
import { BUILT_IN_EMBED_DIMS } from "@orb/contracts/inference";
import { buddyDatabaseUrl, chatParticipants, chats, createBuddyDb, createDb, preCloseHousekeeping } from "@orb/db";
import { bootDatabaseHandle } from "@orb/db/wiring-boot";
import { buddyDatabaseHandle, databaseHandle } from "@orb/db/wiring-driver";
import type { CharacterHandle, CharacterId, ChatId, UserId } from "@orb/kit/ids";
import { castId } from "@orb/kit/ids";
import { createSessionsRolePolicy, createSessionsService } from "@orb/server/domain/sessions";
import { createHostPrincipalResolver, subjectIssuerOf } from "@orb/server/entry/auth";
import {
  createLocalLightUserSeed,
  migrateDataLayout,
  runBootMigrations,
  runBuddyBootMigrations,
  seedDefaultPreset,
  seedOwner,
  seedThemes,
  seedUserContent,
} from "@orb/server/entry/boot";
import { createServices, NO_SHARE_RELAY, SessionsCrypto, UNSUPERVISED_RESTART } from "@orb/server/entry/compose";
import { createProcessSeams } from "@orb/server/entry/compose/process-seams";
import { env } from "@orb/server/foundation/env";
import { createAuditWiring } from "@orb/server/foundation/observability";
import { and, desc, eq } from "drizzle-orm";
import { print } from "../../floor/artifacts/artifacts.ts";
import { refuseDirectInvocation } from "../../floor/cli/entrypoint.ts";
import type { ExitCode } from "../../floor/cli/exit-contract.ts";
import { EXIT } from "../../floor/cli/exit-contract.ts";
import { warn } from "../../floor/cli/log.ts";
import type { Db, Services } from "../contract/types.ts";
import { fakeLocalLightCache } from "../lib/fake-local-light.ts";
import { CHAT_SEED_SESSION_SECRET } from "../lib/fixture.ts";
import { buildTranscript, parseChatArgs, SEED_HANDLE_PREFIX, transcriptFilename } from "../lib/transcript.ts";

refuseDirectInvocation(import.meta.url, "pnpm seed:demo (node tooling/src/seed/cli.ts <demo|chat|multi-user>)");

/** Ensure M heavy-fixture characters exist (reuse by handle, else create); return their ids + names in order. */
async function ensureCharacters(services: Services, owner: Principal, ownerId: UserId, count: number): Promise<{ id: CharacterId; name: string }[]> {
  const characters: { id: CharacterId; name: string }[] = [];
  for (let i = 0; i < count; i += 1) {
    const handle = castId<CharacterHandle>(`${SEED_HANDLE_PREFIX}-${i + 1}`);
    const name = `Character ${i + 1}`;
    const existing = await services.character.findByHandle({ ownerId, handle });
    if (existing !== null) {
      characters.push({ id: existing.characterId, name });
      continue;
    }
    const created = await services.character.create({
      principal: owner,
      input: { handle, name, description: `Deterministic heavy-fixture character ${i + 1}.`, greetings: [{ text: `${name} here.` }] },
    });
    characters.push({ id: created.id, name });
  }
  return characters;
}

/** The import derives `chats.title` from the `<handle>/<leaf>` filename; find the row it wrote so the clean
 *  `--title` can be applied through the real chat verb. */
async function findSeededChatId(db: Db, ownerId: UserId, importedFrom: string): Promise<string | null> {
  const rows = await db
    .select({ id: chats.id })
    .from(chats)
    .innerJoin(chatParticipants, eq(chatParticipants.chatId, chats.id))
    .where(and(eq(chatParticipants.userId, ownerId), eq(chats.importedFrom, importedFrom)))
    .orderBy(desc(chats.createdAt))
    .limit(1);
  return rows[0]?.id ?? null;
}

/** `seed chat --messages N --characters M [--title "…"] [--force]`. */
export async function runChatSeed(argv: readonly string[]): Promise<ExitCode> {
  const args = parseChatArgs(argv);
  const log = (msg: string): void => {
    print(`[seed-chat] ${msg}`);
  };

  if (env.NODE_ENV === "production" && !args.force) {
    warn("[seed-chat] REFUSING: NODE_ENV=production. Dev tooling — re-run with --force only if you truly mean it.");
    return EXIT.violations;
  }

  const now = (): number => Date.now();
  const seams = createProcessSeams();
  await migrateDataLayout({ layout: env.DATA_LAYOUT, env, logger: seams.logger });
  const db = await createDb(env.DATABASE_URL);
  await runBootMigrations({ db, logger: seams.logger, databaseUrl: env.DATABASE_URL, backupDir: env.DATA_LAYOUT.backups });
  const buddyUrl = buddyDatabaseUrl(env.DATABASE_URL);
  const buddyDb = await createBuddyDb(buddyUrl);
  await runBuddyBootMigrations({ db: buddyDb, logger: seams.logger, databaseUrl: buddyUrl, backupDir: env.DATA_LAYOUT.backups });

  const sessionSecret = env.SESSION_SECRET ?? CHAT_SEED_SESSION_SECRET;
  const rolePolicy = createSessionsRolePolicy(env);
  const handles = rolePolicy.ownerHandles();
  // #2481 — the owner is minted through `ensureUser` below, and this CLI never runs the boot sweep, so
  // the per-user seed is the only thing that gives the seeded owner its local-light vector floor.
  // An owner whose encoder this seed binds gets its search sweeps enqueued once services exist (as boot does).
  const ownersBoundBeforeCompose: UserId[] = [];
  const wiringDb = databaseHandle(db);
  const sessionsCrypto = SessionsCrypto.production();
  const audit = createAuditWiring(wiringDb, seams.idSource, seams.logger);
  const bootSessions = createSessionsService({
    audit: audit.log,
    rolePolicy,
    subjectIssuer: subjectIssuerOf(env.AUTH_MODE, env),
    db: wiringDb,
    now,
    sessionSecret,
    idSource: seams.idSource,
    logger: seams.logger,
    crypto: sessionsCrypto,
    seedUserConnections: createLocalLightUserSeed({
      logger: seams.logger,
      db: wiringDb,
      now,
      idSource: seams.idSource,
      onEmbedSpaceBound: (boundOwner) => ownersBoundBeforeCompose.push(boundOwner),
    }),
  });
  const ownerIds = await seedOwner({ db: wiringDb, logger: seams.logger, sessions: bootSessions, ownerHandles: handles });
  const ownerId = ownerIds[0];
  if (ownerId === undefined) {
    throw new Error("seed chat: seedOwner returned no owner id");
  }
  const owner = await createHostPrincipalResolver(bootSessions)(ownerId);

  const built = await createServices({
    ...seams,
    audit,
    rolePolicy,
    db: wiringDb,
    buddyDb: buddyDatabaseHandle(buddyDb),
    now,
    ownerId,
    secretBoxKey: null,
    casDir: env.ASSETS_DIR,
    variantDir: env.DATA_LAYOUT.variants,
    sessionSecret,
    sessionsCrypto,
    holder: "seed-chat",
    // A seed run has no supervisor, so `admin.restart` refuses here.
    serverRestart: UNSUPERVISED_RESTART,
    share: NO_SHARE_RELAY,
    // The seeded local-light rows embed through the scripted cache — no download, no GPU, byte-stable.
    providerSeams: { localLight: { cache: fakeLocalLightCache(BUILT_IN_EMBED_DIMS) } },
  });

  for (const boundOwner of ownersBoundBeforeCompose) {
    built.detachEmbedReindex(boundOwner);
  }
  await built.settleBackground();

  // The idempotent boot seeds (owner cards, default persona, preset, themes) — safe on an already-seeded db.
  await seedDefaultPreset({ db: wiringDb, logger: seams.logger, now });
  await seedThemes({ db: bootDatabaseHandle(wiringDb), logger: seams.logger, now });
  await seedUserContent({ seeder: built.contentSeeder, owner });

  const characters = await ensureCharacters(built.services, owner, ownerId, args.characters);
  log(`characters ready: ${characters.map((c) => `${c.name}(${c.id})`).join(", ")}`);

  const filename = transcriptFilename(`${SEED_HANDLE_PREFIX}-1`, args.title);
  const transcript = buildTranscript({ title: args.title, messageCount: args.messages, characterNames: characters.map((c) => c.name) });
  const chatDescriptor = built.portability.find((e) => e.kind === "chat");
  if (chatDescriptor === undefined) {
    throw new Error("seed chat: no chat portability descriptor (composition changed?)");
  }
  const outcome = await chatDescriptor.importFile(ownerId, { filename, bytes: new TextEncoder().encode(transcript) });
  if (!outcome.ok) {
    throw new Error(`seed chat: import failed — ${outcome.error}`);
  }

  const chatId = await findSeededChatId(db, ownerId, filename);
  if (chatId !== null && outcome.created === true) {
    await built.services.chat.updateTitle({ principal: owner, chatId: castId<ChatId>(chatId), title: args.title });
  }
  log(outcome.created === true ? "imported a fresh chat" : "chat already present (idempotent skip — same bytes)");
  print(
    `\n[seed-chat] DONE.\n  chatId: ${chatId ?? "(not found)"}\n  title:  ${args.title}\n  messages: ${args.messages}\n  characters: ${characters.map((c) => c.name).join(", ")}\n  verify: curl -s "$BASE/api/_debug/db/chat/${chatId ?? "<id>"}" -H "x-debug-token: $DEBUG_TOKEN" | jq '.messages | length'`,
  );

  await preCloseHousekeeping(db);
  await preCloseHousekeeping(buddyDb);
  return EXIT.clean;
}
