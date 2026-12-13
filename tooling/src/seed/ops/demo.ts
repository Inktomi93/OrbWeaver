// The DEV demo-database seeder. Against a fresh db it stands up a populated, verifiable app so every
// `pnpm seed:demo --fresh` yields the same demo state (a group chat, a solo chat with a seeded transcript,
// two humans, personas, a world book, an ingested databank document with real chunks + embeddings, a saved
// preset, and tags) — the manual-verification substrate.
//
// WHY it composes the REAL services (never raw inserts): the seed content flows through the same domain
// verbs the app uses (character/persona/chat/world-info/databank/preset/tag), so a successful seed run is
// ALSO a smoke test of the write paths (FKs, belts, the embeddings single-write-path, the databank ingest
// pipeline). A raw-insert seeder would populate rows while silently bypassing every invariant.
//
// DEV-ONLY (structurally). This is throwaway tooling, NOT a boot path:
//   • Refuses when `NODE_ENV=production` unless `--force` — the scripted vLLM wiring must never become a
//     prod default.
//   • Refuses against a db that already carries demo content (the second-human sentinel) unless `--force`
//     or `--fresh` — so a re-run never dupes and never mutates a db that already looks seeded.
//   • `--fresh` wipes the `data/` db file (+ WAL/SHM sidecars), re-migrates from the baseline, then seeds.
// It writes ONLY through the domain verbs against whatever `DATABASE_URL` points at; it changes no config.

import { rmSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";
import process from "node:process";
import { characterHandleSchema } from "@orb/contracts/character";
import { admitFunder, handleSchema } from "@orb/contracts/identity";
import { BUILT_IN_EMBED_DIMS } from "@orb/contracts/inference";
import {
  buddyDatabaseUrl,
  characterRegexScripts,
  chatBooks,
  chatParticipants,
  chatRegexScripts,
  chats,
  createBuddyDb,
  createDb,
  documentChunks,
  documents,
  globalRegexScripts,
  localPath,
  messages,
  personas,
  preCloseHousekeeping,
  presetRegexScripts,
  regexScripts,
  rosterPresetMembers,
  rosterPresets,
  tags,
  users,
  worldBooks,
  worldEntries,
} from "@orb/db";
import { bootDatabaseHandle } from "@orb/db/wiring-boot";
import { buddyDatabaseHandle, databaseHandle } from "@orb/db/wiring-driver";
import { readSeedAvatar } from "@orb/default-content";
import type { CharacterId, UserId } from "@orb/kit/ids";
import { DEFAULT_CHARACTER_CARDS, WELCOME_ASSISTANT_HANDLE } from "@orb/server/domain/character";
import { createResolveUserEnabled, createSessionsRolePolicy, createSessionsService } from "@orb/server/domain/sessions";
import { createHostPrincipalResolver, subjectIssuerOf } from "@orb/server/entry/auth";
import {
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
import { createAuditWiring, createLogger } from "@orb/server/foundation/observability";
import { print } from "../../floor/artifacts/artifacts.ts";
import { refuseDirectInvocation } from "../../floor/cli/entrypoint.ts";
import type { ExitCode } from "../../floor/cli/exit-contract.ts";
import { EXIT } from "../../floor/cli/exit-contract.ts";
import { warn } from "../../floor/cli/log.ts";
import type { Db, RunFullSeedDeps, RunFullSeedResult, SeedDemoDeps, SeedDemoResult, Services } from "../contract/types.ts";
import { fakeLocalLightCache } from "../lib/fake-local-light.ts";
import {
  DEMO_DOCUMENT_NAME,
  DEMO_DOCUMENT_TEXT,
  DEMO_PRESET_NAME,
  DEMO_TAG_NAME,
  GROUP_CAST_HANDLES,
  GROUP_CAST_SIZE,
  GROUP_CHAT_TITLE,
  SECOND_HUMAN_HANDLE,
  SEED_SESSION_SECRET,
  SOLO_CHAT_TITLE,
  WORLD_BOOK_NAME,
} from "../lib/fixture.ts";
import { parseDemoArgs } from "../lib/transcript.ts";
import { seedDemoPresetRegexTier, seedDemoRegexTiers, seedDemoRosters } from "./demo-library-arms.ts";

refuseDirectInvocation(import.meta.url, "pnpm seed:demo (node tooling/src/seed/cli.ts <demo|chat|multi-user>)");

const FIRST_SEAT_TALKATIVENESS = 0.8;

async function validateRequiredDemoAssets(): Promise<void> {
  const handles = [...DEFAULT_CHARACTER_CARDS.map((card) => card.input.handle), characterHandleSchema.parse("persona-you")];
  const missing: string[] = [];
  for (const handle of handles) {
    if ((await readSeedAvatar(handle)) === null) {
      missing.push(handle);
    }
  }
  if (missing.length > 0) {
    throw new Error(`seed demo: required bundled avatars missing: ${missing.join(", ")}`);
  }
}
const LOOM_ENTRY_PRIORITY = 100;

/** Resolve a `file:` DATABASE_URL to an absolute on-disk path (cwd-relative like the server), else null.
 *  Delegates to `@orb/db`'s `localPath` — the ONE `file:`-URL parser (a local re-derivation here previously
 *  ran `fileURLToPath` on a relative `file:./data/x.db` url, which silently absolutizes the dot-segment
 *  against ROOT to `/data/x.db` instead of throwing — so `--fresh` wiped a file that was never the one
 *  `createDb` actually opened, and every "fresh" reseed silently reused the stale db). */
function dbFilePath(url: string): string | null {
  const raw = localPath(url);
  if (raw === undefined) {
    return null;
  }
  return isAbsolute(raw) ? raw : resolve(process.cwd(), raw);
}

async function countRows(db: Db): Promise<Record<string, number>> {
  const tablesByLabel = {
    users,
    personas,
    chats,
    chatParticipants,
    messages,
    worldBooks,
    worldEntries,
    chatBooks,
    documents,
    documentChunks,
    tags,
    regexScripts,
    globalRegexScripts,
    characterRegexScripts,
    presetRegexScripts,
    chatRegexScripts,
    rosterPresets,
    rosterPresetMembers,
  };
  const pairs = await Promise.all(Object.entries(tablesByLabel).map(async ([label, table]): Promise<[string, number]> => [label, await db.$count(table)]));
  return Object.fromEntries(pairs);
}

/** Run a best-effort seeded chat turn: on offline-model failure, log the honest limitation and continue —
 *  the greeting transcript is already committed, so a demo db is valid either way. */
async function tryTurn(
  run: () => ReturnType<Services["chat"]["send"]>,
  log: (msg: string) => void,
  label: string,
): Promise<Awaited<ReturnType<Services["chat"]["send"]>> | null> {
  // the skipped live turn is reported through the injected `log` at tryTurn in demo.ts, which runDemoSeed binds to `print` (stdout, runDemoSeed in demo.ts); the greeting transcript is already committed. Ends if the failed turn stops being logged.
  try {
    const result = await run();
    log(`${label}: seeded a scripted assistant turn`);
    return result;
  } catch (err) {
    log(`${label}: skipped live turn (${err instanceof Error ? err.message : String(err)}) — greeting transcript kept`);
    return null;
  }
}

/** Populate the demo through the supplied production graph; its caller owns send failure policy. */
export async function seedDemoContent(deps: SeedDemoDeps): Promise<SeedDemoResult> {
  const { services, built, owner, ownerId, principalFor, runTurn, log } = deps;

  // A second human (idempotent: ensureUser upserts by handle). Passwordless — a demo participant, not a
  // login; sidesteps the AUTH_MODE=local password-hash SESSION_SECRET requirement.
  const secondId = deps.secondUserId ?? (await built.sessions.ensureUser(handleSchema.parse(SECOND_HUMAN_HANDLE)));
  const second = await principalFor(secondId);
  log(`second human ready: ${SECOND_HUMAN_HANDLE}`);

  // A persona for the second human (the owner already has the default "You" persona from boot).
  const secondPersona = await services.persona.create({
    principal: second,
    input: { name: "Companion", description: "A curious co-pilot exploring the Loom alongside you.", starred: true },
  });

  // Resolve the boot-seeded default characters by handle.
  const handleToId = new Map<string, CharacterId>();
  for (const card of DEFAULT_CHARACTER_CARDS) {
    const ref = await services.character.findByHandle({ ownerId, handle: card.input.handle });
    if (ref !== null) {
      handleToId.set(card.input.handle, ref.characterId);
    }
  }
  const assistantId = handleToId.get(WELCOME_ASSISTANT_HANDLE);
  const groupCharIds = GROUP_CAST_HANDLES.map((h) => handleToId.get(h)).filter((id): id is CharacterId => id !== undefined);
  let solo: SeedDemoResult["solo"] = null;
  let group: SeedDemoResult["group"] = null;
  let soloTurn: SeedDemoResult["soloTurn"] = null;
  let groupTurn: SeedDemoResult["groupTurn"] = null;
  let worldBook: SeedDemoResult["worldBook"] = null;
  const seededWorldEntries: SeedDemoResult["worldEntries"][number][] = [];
  let regexTiers: SeedDemoResult["regexTiers"] = null;
  let rosters: SeedDemoResult["rosters"] = [];

  // The greeting is verbatim; the caller owns whether a refused subsequent send aborts the seed.
  if (assistantId !== undefined) {
    solo = await services.chat.startChat({ principal: owner, characterIds: [assistantId], opening: "first-message", title: SOLO_CHAT_TITLE });
    const soloChatId = solo.chat.id;
    soloTurn = await runTurn(() => services.chat.send({ principal: owner, chatId: soloChatId, content: "Hi! Can you show me what this app can do?" }), "solo");
    log(`solo chat created: ${SOLO_CHAT_TITLE}`);
  }

  // Group chat — 3 characters greet-all, both humans, varied roster knobs. The second human joins via the
  // real invite→accept chokepoint (the only public human-join path).
  if (groupCharIds.length >= GROUP_CAST_SIZE) {
    group = await services.chat.startChat({ principal: owner, characterIds: groupCharIds, opening: "greet-all", title: GROUP_CHAT_TITLE });
    const groupChatId = group.chat.id;
    // Group config + per-seat roster tuning are POST-CREATE writes now (R2 retired the creation-time draft
    // carry) — apply them against the real room the same way the group-config/roster panels do.
    await services.chat.setGroupConfig({
      principal: owner,
      chatId: group.chat.id,
      config: { output: "per-speaker", autoMode: false, allowSelfResponses: false },
    });
    const firstSeat = group.chat.participants.find((p) => p.characterId === groupCharIds[0]);
    if (firstSeat !== undefined) {
      await services.chat.setSeatKnobs({
        principal: owner,
        chatId: group.chat.id,
        participantId: firstSeat.id,
        patch: { talkativeness: FIRST_SEAT_TALKATIVENESS },
      });
    }
    await services.chat.createInvite({ principal: owner, chatId: group.chat.id, input: { invitedHandle: second.handle } });
    // The mint returns only the link token; the room is new, so its one listed invite is the one just minted.
    const [invite] = await services.chat.listInvites({ principal: owner, chatId: group.chat.id });
    if (invite === undefined) {
      throw new Error("the seeded group chat listed no invite after the mint");
    }
    await services.chat.acceptInvite({ principal: second, inviteId: invite.id });
    groupTurn = await runTurn(
      () => services.chat.send({ principal: owner, chatId: groupChatId, content: "Everyone here? Let's plan the next splice." }),
      "group",
    );
    log(`group chat created: ${GROUP_CHAT_TITLE} (+${SECOND_HUMAN_HANDLE} joined)`);

    // A world book with entries, attached to the group chat.
    const created = await services.worldInfo.createBook({ principal: owner, input: { name: WORLD_BOOK_NAME } });
    const book = await services.worldInfo.updateBook({ principal: owner, bookId: created.id, input: { description: "Lore for the demo group chat." } });
    worldBook = book;
    const loom = await services.worldInfo.createEntry({
      principal: owner,
      bookId: book.id,
      input: { title: "The Loom", content: "The great orbital engine binding the habitats into one turning wheel." },
    });
    seededWorldEntries.push(
      await services.worldInfo.updateEntry({ principal: owner, entryId: loom.id, input: { keys: ["loom", "wheel"], priority: LOOM_ENTRY_PRIORITY } }),
    );
    const weavers = await services.worldInfo.createEntry({
      principal: owner,
      bookId: book.id,
      input: { title: "The Weavers", content: "Keepers who re-splice frayed threads by hand, singing the counting songs." },
    });
    seededWorldEntries.push(await services.worldInfo.updateEntry({ principal: owner, entryId: weavers.id, input: { keys: ["weaver", "weavers", "splice"] } }));
    await services.worldInfo.attachToChat({ principal: owner, chatId: group.chat.id, bookId: book.id });
    log(`world book created + attached: ${WORLD_BOOK_NAME}`);

    regexTiers = await seedDemoRegexTiers({ services, owner, log }, { assistantId, chatId: group.chat.id });
    rosters = await seedDemoRosters({ services, owner, log }, { assistantId, groupCharIds });
  }

  // A databank document (paste-origin) + a synchronous ingest so document_chunks + embeddings exist. The seed is no
  // request, so the owner funds the write's space read only after a fresh enabled read.
  const funder = await admitFunder(createResolveUserEnabled(built.sessions), ownerId);
  if (funder === null) {
    throw new Error("seed demo: the owner account is disabled");
  }
  const upload = await services.databank.createFromText({
    signal: new AbortController().signal,
    principal: owner,
    funder,
    name: DEMO_DOCUMENT_NAME,
    text: DEMO_DOCUMENT_TEXT,
  });
  const ingest = await built.databankIngest.ingestDocument({ documentId: upload.document.id, signal: new AbortController().signal });
  log(`databank document ingested: ${DEMO_DOCUMENT_NAME} (${ingest.chunksUpserted} chunk(s) embedded)`);

  // A saved generation preset.
  const preset = await services.preset.create({ userId: ownerId, name: DEMO_PRESET_NAME, kind: "chat" });
  log(`preset created: ${DEMO_PRESET_NAME}`);

  const presetRegex = await seedDemoPresetRegexTier({ services, owner, log }, preset.id);

  // A tag, attached to the assistant character.
  const tag = await services.tag.createTag({ principal: owner, input: { name: DEMO_TAG_NAME } });
  if (assistantId !== undefined) {
    await services.tag.attachTag({ principal: owner, tagId: tag.id, targetType: "character", targetId: assistantId });
  }
  log(`tag created + attached: ${DEMO_TAG_NAME}`);
  return {
    secondUserId: secondId,
    secondPersona,
    solo,
    group,
    soloTurn,
    groupTurn,
    worldBook,
    worldEntries: seededWorldEntries,
    regexTiers,
    presetRegex,
    rosters,
    document: upload,
    ingest,
    preset,
    tag,
  };
}

/** The reusable seed core (shared by the CLI + the tooling int test): seed the owner, compose the production
 *  service graph, run the idempotent boot seeds, then — unless the demo
 *  sentinel is already present and `force` is off — augment with the demo content. Assumes `db` is already
 *  migrated. */
export async function runFullSeed(deps: RunFullSeedDeps): Promise<RunFullSeedResult> {
  const { db, buddyDb, now, sessionSecret, log } = deps;

  await Promise.resolve(deps.validateRequiredAssets?.());

  const rolePolicy = createSessionsRolePolicy(env);
  const handles = rolePolicy.ownerHandles();
  // The owner is minted through `ensureUser` below, before services exist, and this seeder runs no boot sweep. The
  // per-user seed asks the runtime which tasks a row serves, so each account minted here is seeded through the composed
  // seed once services exist.
  const mintedBeforeCompose: UserId[] = [];
  const wiringDb = databaseHandle(db);
  const seams = createProcessSeams();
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
    seedUserConnections: (userId) => {
      mintedBeforeCompose.push(userId);
      return Promise.resolve();
    },
  });
  const ownerIds = await seedOwner({ db: wiringDb, logger: seams.logger, sessions: bootSessions, ownerHandles: handles });
  const ownerId = ownerIds[0];
  if (ownerId === undefined) {
    throw new Error("seed demo: seedOwner returned no owner id");
  }
  const principalFor = createHostPrincipalResolver(bootSessions);
  const owner = await principalFor(ownerId);

  const built = await createServices({
    ...seams,
    audit,
    rolePolicy,
    db: wiringDb,
    buddyDb: buddyDatabaseHandle(buddyDb),
    now,
    ownerId,
    secretBoxKey: null,
    casDir: deps.casDir,
    variantDir: deps.variantDir,
    sessionSecret,
    sessionsCrypto,
    holder: "seed-demo",
    // A seed run has no supervisor, so `admin.restart` refuses here.
    serverRestart: UNSUPERVISED_RESTART,
    share: NO_SHARE_RELAY,
    // The seeded local-light rows embed through the scripted cache (the owner's rows come from the composed
    // per-user seed below; this seeder runs no boot sweep); there is
    // no chat connection, so the best-effort turns below log `no-connection` and keep the greeting transcript.
    providerSeams: { localLight: { cache: fakeLocalLightCache(BUILT_IN_EMBED_DIMS) } },
  });

  for (const minted of mintedBeforeCompose) {
    await built.seedUserConnections(minted);
  }
  await built.settleBackground();

  // The idempotent boot seeds (owner cards + avatars, default persona, preset, themes) — safe to re-run.
  await seedDefaultPreset({ logger: seams.logger, db: wiringDb, now });
  await seedThemes({ logger: seams.logger, db: bootDatabaseHandle(wiringDb), now });
  await seedUserContent({ seeder: built.contentSeeder, owner });
  log("boot seeds applied (characters + avatars, default persona, preset, themes)");

  // Sentinel: the second human. Present ⇒ the demo content is already seeded; skip unless forced.
  const existingSecond = await built.sessions.resolveHandle(handleSchema.parse(SECOND_HUMAN_HANDLE));
  if (existingSecond !== null && !deps.force) {
    log(`demo content already present (${SECOND_HUMAN_HANDLE} exists) — re-run with --fresh to rebuild. Skipping augmentation.`);
    return { built, ownerId, augmented: false };
  }

  await seedDemoContent({ services: built.services, built, owner, ownerId, principalFor, runTurn: (run, label) => tryTurn(run, log, label), log });
  return { built, ownerId, augmented: true };
}

// The main and buddy files with their WAL and SHM sidecars.
function wipeDatabaseFiles(paths: readonly string[]): void {
  for (const path of paths) {
    for (const suffix of ["", "-wal", "-shm"]) {
      rmSync(path + suffix, { force: true });
    }
  }
}

/** `pnpm seed:demo [--fresh] [--force]`. */
export async function runDemoSeed(argv: readonly string[]): Promise<ExitCode> {
  const args = parseDemoArgs(argv);
  const log = (msg: string): void => {
    print(`[seed:demo] ${msg}`);
  };

  if (env.NODE_ENV === "production" && !args.force) {
    warn("[seed:demo] REFUSING: NODE_ENV=production. This is dev tooling — re-run with --force only if you truly mean it.");
    return EXIT.violations;
  }

  // the missing-avatar message goes to the operator through `warn` (stderr) at runDemoSeed in demo.ts and runDemoSeed returns EXIT.toolError, which main in seed/cli.ts returns as the process exit. Ends if either the warn or the returned code is removed.
  try {
    await validateRequiredDemoAssets();
  } catch (error) {
    warn(error instanceof Error ? error.message : String(error));
    return EXIT.toolError;
  }

  // The layout move first, so a `--fresh` wipe and the open below both address the db's current location.
  await migrateDataLayout({ layout: env.DATA_LAYOUT, env, logger: createLogger(env.LOG_LEVEL, null) });
  const filePath = dbFilePath(env.DATABASE_URL);
  if (args.fresh) {
    if (filePath === null) {
      warn(`[seed:demo] --fresh requires a file: DATABASE_URL (got ${env.DATABASE_URL}).`);
      return EXIT.violations;
    }
    wipeDatabaseFiles([filePath, dbFilePath(buddyDatabaseUrl(env.DATABASE_URL)) ?? filePath]);
    log(`--fresh: wiped ${filePath} (+ WAL/SHM)`);
  }

  const now = (): number => Date.now();
  const db = await createDb(env.DATABASE_URL);
  await runBootMigrations({
    db,
    logger: createLogger(env.LOG_LEVEL, null),
    databaseUrl: env.DATABASE_URL,
    backupDir: env.DATA_LAYOUT.backups,
  });
  const buddyUrl = buddyDatabaseUrl(env.DATABASE_URL);
  const buddyDb = await createBuddyDb(buddyUrl);
  await runBuddyBootMigrations({ db: buddyDb, logger: createLogger(env.LOG_LEVEL, null), databaseUrl: buddyUrl, backupDir: env.DATA_LAYOUT.backups });
  log("db migrated from the baseline");

  await runFullSeed({
    db,
    buddyDb,
    now,
    sessionSecret: env.SESSION_SECRET ?? SEED_SESSION_SECRET,
    casDir: env.ASSETS_DIR,
    variantDir: env.DATA_LAYOUT.variants,
    // --fresh always re-augments (the db was just wiped); --force overrides the "already seeded" sentinel.
    force: args.force || args.fresh,
    log,
  });

  print(`\n[seed:demo] DONE. Demo db contents:\n${JSON.stringify(await countRows(db), null, 2)}`);
  await preCloseHousekeeping(db);
  await preCloseHousekeeping(buddyDb);
  return EXIT.clean;
}
