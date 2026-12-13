// The operator's recovery for a forgotten `local` owner password, run where the app's data lives:
// `docker compose exec orbweaver node packages/server/src/entry/reset-owner-password.ts` in the container, or
// `pnpm start --reset-owner-password` on a source install. It reads the env and the data dir the server reads, sets a
// generated password on the owner row, signs the owner out everywhere, and writes the password to `secrets/`.
// SECURITY: a process entry, never a route; nothing on the network reaches it. Whoever can run it can already read the
// database and the session secret that peppers every password, so it grants nothing that access lacks. It never prints
// the password, because a terminal transcript is pasted as readily as a container log.

import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import process from "node:process";
import { closeDb, createDb } from "@orb/db";
import { localPath } from "@orb/db/local-path";
import { databaseHandle } from "@orb/db/wiring-driver";
import type { Handle } from "@orb/kit/ids";
import { createResetOwnerPassword } from "#domain/sessions";
import { INITIAL_PASSWORD_FILE_NAME } from "#foundation/data-layout";
import { fileReadCommand, installKind } from "#foundation/env/record";
import { EnvRefusedError } from "#foundation/env/refusal";
import { createAuditWiring } from "#foundation/observability";
import { createPasswordHasher, generatePassword } from "#infra/auth";
import { keyfileReport, removeSecretFile, resolveSessionSecret, writeSecretFile } from "#infra/crypto";
import { SESSION_SECRET_ENV } from "../foundation/data-layout/contract.ts";
import type { ProcessSeams } from "./compose/process-seams.ts";

const EXIT_REFUSED = 1;
const LOCAL_MODE = "local";

function refuse(message: string): number {
  process.stderr.write(`reset-owner-password: ${message}\n`);
  return EXIT_REFUSED;
}

// The process seams parse the env as they load, so a refused key prints as the server's own refusal.
const { createProcessSeams } = await import("./compose/process-seams.ts").catch((err: unknown) => {
  if (err instanceof EnvRefusedError) {
    process.stderr.write(`${err.message}\n`);
    process.exit(EXIT_REFUSED);
  }
  throw err;
});

// Set the hash on the owner row; the owner's handle, or null when the database has no owner yet.
async function writeOwnerPassword(seams: ProcessSeams, passwordHash: string): Promise<Handle | null> {
  const db = await createDb(seams.env.DATABASE_URL);
  try {
    const handle = databaseHandle(db);
    const audit = createAuditWiring(handle, seams.idSource, seams.logger);
    // This process composes its own root, so it mints the one real clock it injects.
    const reset = createResetOwnerPassword({ db: handle, now: () => Date.now(), auditStatementAfterWrite: audit.statementAfterWrite });
    return (await reset(passwordHash))?.handle ?? null;
  } finally {
    closeDb(db);
  }
}

async function resetOwnerPassword(seams: ProcessSeams): Promise<number> {
  const { env } = seams;
  if (env.AUTH_MODE !== LOCAL_MODE) {
    return refuse(`this install signs in with AUTH_MODE=${env.AUTH_MODE}, which uses no owner password. Run this on an AUTH_MODE=${LOCAL_MODE} install.`);
  }
  // createDb makes a missing file, so a run from the wrong place would leave an empty database behind.
  const databasePath = localPath(env.DATABASE_URL);
  if (databasePath === undefined) {
    return refuse("DATABASE_URL does not name a local file; run this where the database file lives.");
  }
  if (!existsSync(databasePath)) {
    return refuse(`there is no database at ${resolve(databasePath)}. Run this where the app keeps its data: inside its container, or in its own folder.`);
  }
  const secret = resolveSessionSecret(
    { explicit: env.SESSION_SECRET, databaseUrl: env.DATABASE_URL, secretsDir: env.DATA_LAYOUT.secrets },
    keyfileReport(env.NODE_ENV),
  );
  if (secret.kind === "absent" || secret.value === null) {
    const where = secret.path === null ? SESSION_SECRET_ENV : resolve(secret.path);
    return refuse(`no usable session secret at ${where}, so no new password could sign in. Restore it from the backup taken with the database.`);
  }

  const password = generatePassword();
  const passwordHash = await createPasswordHasher(secret.value).hash(password);
  const passwordFile = resolve(join(env.DATA_LAYOUT.secrets, INITIAL_PASSWORD_FILE_NAME));
  // The file is written first: a database write whose file write then failed would leave nobody knowing the password.
  await writeSecretFile(passwordFile, `${password}\n`);
  let ownerHandle: Handle | null;
  try {
    ownerHandle = await writeOwnerPassword(seams, passwordHash);
  } catch (err) {
    await removeSecretFile(passwordFile);
    throw err;
  }
  if (ownerHandle === null) {
    await removeSecretFile(passwordFile);
    return refuse("this database has no owner account yet. Start the app once; its first boot creates the owner.");
  }
  process.stdout.write(
    [
      `reset-owner-password: set a new password for ${ownerHandle} and signed it out on every device.`,
      `Read the password with: ${fileReadCommand(installKind(env) === "container", passwordFile)}`,
      "Sign in, change the password in Settings, then delete that file.",
      "",
    ].join("\n"),
  );
  return 0;
}

process.exitCode = await resetOwnerPassword(createProcessSeams());
