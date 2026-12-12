// Regenerate only shipped card and avatar vectors through the production runtime and card projection.
import { createHash } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { OWNER_HANDLES_KEY } from "@orb/contracts/identity";
import { BUILT_IN_EMBED_DIMS } from "@orb/contracts/inference";
import { createBuddyDb, createDb, runMigrations } from "@orb/db";
import { buddyDatabaseHandle, databaseHandle } from "@orb/db/wiring-driver";
import type { SeedVectorKind } from "@orb/default-content";
import { readSeedAvatar } from "@orb/default-content";
import type { CharacterHandle, Handle } from "@orb/kit/ids";
import { castId } from "@orb/kit/ids";
import { buildCardEmbedText, DEFAULT_CHARACTER_CARDS } from "@orb/server/domain/character";
import { createSessionsRolePolicy } from "@orb/server/domain/sessions";
import { createHostPrincipalResolver } from "@orb/server/entry/auth";
import { createServices, NO_SHARE_RELAY, SessionsCrypto, UNSUPERVISED_RESTART } from "@orb/server/entry/compose";
import { createProcessSeams } from "@orb/server/entry/compose/process-seams";
import { env } from "@orb/server/foundation/env";
import { createAuditWiring } from "@orb/server/foundation/observability";

const root = fileURLToPath(new URL("../", import.meta.url));
const SEED_AUTHOR = castId<Handle>("seed-vector-author");
const output = join(root, "packages/default-content/embeddings.json");
const scratch = await mkdtemp(join(tmpdir(), "orb-seed-vectors-"));
// Native database extensions may create sidecars relative to cwd; keep them inside the disposable run.
process.chdir(scratch);
const db = await createDb(pathToFileURL(join(scratch, "seed.sqlite")).href);
await runMigrations(db, join(root, "packages/db/src/migrations"));
const buddyDb = await createBuddyDb(pathToFileURL(join(scratch, "seed-buddy.sqlite")).href);
await runMigrations(buddyDb, join(root, "packages/db/src/buddy/migrations"));
const seams = createProcessSeams();
const wiringDb = databaseHandle(db);
const built = await createServices({
  ...seams,
  audit: createAuditWiring(wiringDb, seams.idSource, seams.logger),
  db: wiringDb,
  buddyDb: buddyDatabaseHandle(buddyDb),
  now: Date.now,
  ownerId: undefined,
  // The isolated author owns this disposable box, so the admin settings verb can turn corpus indexing off.
  rolePolicy: createSessionsRolePolicy({ ...env, [OWNER_HANDLES_KEY]: SEED_AUTHOR }),
  secretBoxKey: null,
  sessionSecret: null,
  sessionsCrypto: SessionsCrypto.production(),
  casDir: join(scratch, "cas"),
  variantDir: join(scratch, "variants"),
  serverRestart: UNSUPERVISED_RESTART,
  share: NO_SHARE_RELAY,
  providerSeams: { localLight: { cacheDir: process.argv[2], device: "cpu", embedDtype: "q8", allowRemoteModels: false } },
});
const rows: { kind: SeedVectorKind; source: string; hash: string; model: string; dim: number; textEncodingVersion: number | null; vector: number[] }[] = [];
const hash = (content: string | Uint8Array): string => createHash("sha256").update(content).digest("hex");
// `textEncodingVersion` is the encoder's text windowing recipe for a card-text row and `null` for an image row: the store
// serves a text seed only to an encoder that runs the same recipe.
function add(
  seed: { readonly kind: SeedVectorKind; readonly source: string; readonly content: string | Uint8Array; readonly textEncodingVersion: number | null },
  result: { readonly model: string; readonly vectors: readonly (Float32Array | null)[] },
): void {
  const { kind, source, content, textEncodingVersion } = seed;
  const vector = result.vectors[0];
  if (vector === null || vector === undefined || vector.length !== BUILT_IN_EMBED_DIMS || !vector.every(Number.isFinite)) {
    throw new Error(`No complete seed vector for ${source}`);
  }
  rows.push({ kind, source, hash: hash(content), model: result.model, dim: vector.length, textEncodingVersion, vector: [...vector] });
  process.stdout.write(`${kind} ${source} ${result.model} ${vector.length}\n`);
}
// A one-shot build script: nothing above it cancels, so its model calls share one signal that never aborts.
const signal = new AbortController().signal;
try {
  const ownerId = await built.sessions.ensureUser(SEED_AUTHOR);
  const author = await createHostPrincipalResolver(built.sessions)(ownerId);
  await built.services.settings.updateAppSettings({ principal: author, partial: { corpusAutoindex: false } });
  const roles = built.runtime.roleClientsFor(author);
  const encoder = await roles.resolved("embed", signal);
  const user = await built.sessions.loadUserById(ownerId);
  if (encoder === null || user === null) {
    throw new Error("The isolated seed account has no local encoder");
  }
  const textEncoding = encoder.capability.kind === "embedding" ? (encoder.capability.embedding.localTextEncoding?.version ?? null) : null;
  await built.services.connection.setBinding({
    principal: author,
    task: "imageEmbed",
    connectionId: encoder.connectionId,
  });
  for (const card of DEFAULT_CHARACTER_CARDS) {
    const text = buildCardEmbedText({
      name: card.input.name,
      description: card.input.description,
      personality: card.input.personality ?? null,
      scenario: card.input.scenario ?? null,
      greetings: card.input.greetings ?? [],
    });
    add({ kind: "card-text", source: card.input.handle, content: text, textEncodingVersion: textEncoding }, await roles.embed(text, { signal }));
  }
  const avatars = [...DEFAULT_CHARACTER_CARDS.map((card) => card.input.handle), castId<CharacterHandle>("persona-you")];
  // Image embedding runs through the executor, as every production image embed does.
  const { resolved: imageEncoder } = await built.runtime.resolve({
    reach: "full",
    signal,
    task: "imageEmbed",
    principal: author,
    connectionId: encoder.connectionId,
  });
  for (const handle of avatars) {
    const avatar = await readSeedAvatar(handle);
    if (avatar === null) {
      throw new Error(`Missing shipped avatar ${handle}`);
    }
    add(
      { kind: "image-raw", source: handle, content: avatar.bytes, textEncodingVersion: null },
      await built.runtime.executor.imageEmbed({
        signal,
        connection: imageEncoder,
        input: { kind: "image", input: avatar.bytes },
      }),
    );
  }
  await writeFile(output, `${JSON.stringify(rows)}\n`);
  process.stdout.write(`Wrote ${rows.length} vectors to ${output}\n`);
} finally {
  await built.runtime.localLight.close();
  await rm(scratch, { recursive: true, force: true });
}
