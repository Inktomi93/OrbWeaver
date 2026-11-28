// verb: enableSignIn — the owner's Start sharing on a just-me install turns password sign-in on for good (D255). The
// running process never changes mode: the switch rewrites `.env` and asks the supervisor for a new process.
//
// ORDER IS THE SECURITY CONTRACT. Each step runs only after the one before it held:
//   1. The owner password is stored and proven to sign the owner in, so the restarted server, which signs people in
//      by password, never runs with an unclaimed owner and never locks the owner out.
//   2. Multi-human seating and discreet login turn on. A failure in step 3 puts them back.
//   3. `.env` gets the local mode and a loopback `BIND_HOST` pin, in one atomic replace. It is the one write that
//      changes who can sign in, so it is the last step that can fail.
//   4. The supervised restart.
//
// LOOPBACK ONLY (D255). The pin replaces whatever `BIND_HOST` held. Friends reach the restarted server only through the
// relay's share link, which reaches the app over loopback. Production `local` with no pin listens on every interface
// over plain http, so dropping the pin would serve the sign-in page to every network this machine joins. The IP
// certificate needs a listener beyond loopback, so its precondition refuses it under the pin. Reach from other devices
// is `pnpm start --setup`'s choice, never this button's.
//
// A failure leaves the install single-user: the mode and `.env` as they were, and the seating put back. A stored password
// stays, because it is the owner's own credential and single-user never reads it.
//
// Refused before step 1 outside single-user, in a container (the host's env file is outside the app's reach), when no
// supervisor would start the server again, and when the shell exports `AUTH_FALLBACK=owner`, which the restarted
// server would refuse to boot beside while the owner's browser waits on it.

import {
  AUTH_FALLBACK_KEY,
  BIND_HOST_KEY,
  COMPOSE_UP_COMMAND,
  CONTAINER_ENV_FILE,
  envFileText,
  LOOPBACK_BIND_HOST,
  OWNER_FALLBACK,
  SETUP_COMMAND,
  SETUP_FRIENDS_ANSWER,
  signInModeEnvLines,
} from "@orb/contracts/identity";
import type { EnvEdit } from "@orb/kit/env-file";
import { DomainConflictError, DomainOperationError } from "@orb/kit/errors";
import { errnoCode } from "#primitives/errno";
import type { EnableSignInParams } from "../contract/params.ts";
import type { ShareContext, ShareService } from "../contract/service.ts";
import { SIGN_IN_SWITCH_CODES } from "../contract/service.ts";

const LOCAL_LINES = signInModeEnvLines("local");
const SWITCH_ENV_EDITS: readonly EnvEdit[] = [...LOCAL_LINES.map(([key, value]) => ({ key, value })), { key: BIND_HOST_KEY, value: LOOPBACK_BIND_HOST }];
const NEW_ENV_FILE_HEADER = `# Written when the owner turned on sign-in in the app; ${SETUP_COMMAND} changes it. Every other setting is in .env.example.`;

type SwitchContext = Pick<
  ShareContext,
  | "requireOwner"
  | "authMode"
  | "ownerFallbackExported"
  | "install"
  | "serverRestart"
  | "setOwnerPassword"
  | "ownerPasswordSignsIn"
  | "enableSeating"
  | "editEnvFile"
  | "audit"
  | "now"
  | "logger"
>;

function refuseUnswitchable(ctx: SwitchContext): void {
  if (ctx.authMode !== "single-user") {
    throw new DomainOperationError(SIGN_IN_SWITCH_CODES.notSingleUser, "This server already signs people in, so there is nothing to turn on.");
  }
  if (ctx.install === "container") {
    throw new DomainOperationError(
      SIGN_IN_SWITCH_CODES.container,
      `The app cannot change a container's sign-in mode. Put ${envFileText(LOCAL_LINES)} in ${CONTAINER_ENV_FILE}, then run ${COMPOSE_UP_COMMAND}.`,
    );
  }
  if (!ctx.serverRestart.supervised) {
    throw new DomainOperationError(
      SIGN_IN_SWITCH_CODES.unsupervised,
      `This server was not started by pnpm start, so nothing would start it again. Stop it, then run ${SETUP_COMMAND} and choose "${SETUP_FRIENDS_ANSWER}".`,
    );
  }
  if (ctx.ownerFallbackExported) {
    throw new DomainOperationError(
      SIGN_IN_SWITCH_CODES.ownerFallbackExported,
      `The shell that ran pnpm start sets ${AUTH_FALLBACK_KEY}=${OWNER_FALLBACK}, and a server that signs people in by password will not start beside it. Remove ${AUTH_FALLBACK_KEY} from that shell, run pnpm start again, then turn on sign-in.`,
    );
  }
}

async function writeEnv(ctx: SwitchContext): Promise<void> {
  try {
    await ctx.editEnvFile(SWITCH_ENV_EDITS, NEW_ENV_FILE_HEADER);
  } catch (error) {
    ctx.logger.warn({ err: error }, "share: the sign-in switch could not write .env; the server stays single-user");
    const code = errnoCode(error);
    // biome-ignore lint/style/useErrorCause: the cause names a host path; it is logged above and kept off the owner's wire answer.
    throw new DomainOperationError(
      SIGN_IN_SWITCH_CODES.envWriteFailed,
      `The server could not write its .env file${code === undefined ? "" : ` (${code})`}, so it stays single-user. Check that the Orbweaver folder is writable, then try again.`,
    );
  }
}

async function runSwitch(ctx: SwitchContext, { principal, password }: EnableSignInParams): Promise<void> {
  await ctx.setOwnerPassword(principal, password);
  if (!(await ctx.ownerPasswordSignsIn(principal, password))) {
    throw new DomainOperationError(
      SIGN_IN_SWITCH_CODES.passwordUnconfirmed,
      "The owner password was stored but does not sign you in, so the server stays single-user.",
    );
  }
  const restoreSeating = await ctx.enableSeating();
  try {
    await writeEnv(ctx);
  } catch (error) {
    await restoreSeating();
    throw error;
  }
  await ctx.audit({ actorUserId: principal.userId, action: "share.enableSignIn", entityType: "server" }, ctx.now());
  ctx.serverRestart.restart();
}

export function createEnableSignIn(ctx: SwitchContext): ShareService["enableSignIn"] {
  // Set before the first await, so two presses can never both write; a restart ends the process, so success keeps it.
  let switching = false;
  return async (params: EnableSignInParams) => {
    ctx.requireOwner(params.principal);
    refuseUnswitchable(ctx);
    if (switching) {
      throw new DomainConflictError("Sign-in is already being turned on.");
    }
    switching = true;
    try {
      await runSwitch(ctx, params);
    } catch (error) {
      switching = false;
      throw error;
    }
  };
}
