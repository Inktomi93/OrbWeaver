// The Share card's view-model: the share preconditions as rows, the start refusal each row owns, and the
// memory that notices a relay coming back under a new URL. Pure, so every verdict is unit-proved.

import type {
  AuthMode,
  IpCertificateFailureCode,
  IpCertificateRefusal,
  IpCertificateSetting,
  IpCertificateState,
  RelayBinaryRefusal,
  RelayDownReason,
  RelayStatus,
  ShareRefusal,
  ShareState,
  ShareStatus,
  SignInModeView,
} from "@orb/contracts/identity";
import { IP_CERTIFICATE_REFUSALS, RELAY_BINARY_REFUSALS, SHARE_MODE_REFUSAL, SHARE_REFUSALS } from "@orb/contracts/identity";
import type { EffectiveAppConfig } from "@orb/contracts/settings";
import { trpcErrorReason } from "#lib";

export type ShareFactsView = Pick<SignInModeView, "mode"> &
  Pick<EffectiveAppConfig, "localMultiUser" | "discreetLogin"> & { readonly refusal: ShareStartFailure["code"] | null };

export type PreconditionRow = Readonly<{ id: (typeof SHARE_PRECONDITIONS)[number]; verdict: (typeof PRECONDITION_VERDICTS)[number] }>;

export type IpCertificateRefusalView = Pick<ShareStartFailure, "message">;

const SHARE_PRECONDITIONS = ["mode", "owner", "seating", "relay"] as const;

type SharePrecondition = (typeof SHARE_PRECONDITIONS)[number];

const PRECONDITION_VERDICTS = ["met", "unmet", "waiting", "unchecked", "refused"] as const;

type PreconditionVerdict = (typeof PRECONDITION_VERDICTS)[number];

type ShareStartRefusal = ShareRefusal | RelayBinaryRefusal;

export interface ShareStartFailure {
  readonly code: ShareStartRefusal;
  readonly message: string;
}

export interface IpCertificateFormValues {
  readonly address: string;
  readonly httpsPort: number | null;
  readonly challengePort: number | null;
}

/** How a visitor signs in under each mode, in the words the mode row and the Multi-user sign-in helper both use. */
export const MODE_NAME: Record<AuthMode, string> = {
  "single-user": "single-user, no sign-in",
  local: "handle and password",
  oidc: "your identity provider",
  "forward-header": "your reverse proxy",
};

// The rows the card shows before a share starts, in the order the server checks them.

// A row's verdict. `unmet` is known now and its fix comes first; `waiting` hangs on an earlier row; `unchecked` is
// decided by the server at start; `refused` is the server's answer to the last start, which a new start re-checks.

// Whether a verdict holds the Start button until its fix is done.
const VERDICT_BLOCKS_START: Record<PreconditionVerdict, boolean> = {
  met: false,
  unmet: true,
  waiting: true,
  unchecked: false,
  refused: false,
};

// A `share.start` refusal the card can explain: a precondition, or the relay binary.

/** The coded refusal off a failed `share.start`, with the server's sentence, which names the fix. */

// The mode row's verdict is the one share rule: a mode the server refuses is unmet. The card never shows the rows
// under oidc (it names the box's own address instead), so only single-user and forward-header reach `unmet` here.
function modeVerdict(mode: AuthMode): "met" | "unmet" {
  return SHARE_MODE_REFUSAL[mode] === null ? "met" : "unmet";
}

/** The row that shows a refusal's sentence. The two mode refusals repeat what the mode row already knows. */
export function refusalRow(code: ShareStartRefusal): SharePrecondition {
  switch (code) {
    case "share_single_user":
    case "share_forward_header":
    case "share_oidc":
      return "mode";
    case "share_owner_unclaimed":
      return "owner";
    case "relay_platform_unsupported":
    case "relay_binary_download_failed":
    case "relay_binary_checksum_mismatch":
      return "relay";
    default: {
      const exhaustive: never = code;
      return exhaustive;
    }
  }
}

// The owner row is refused only by the unclaimed-owner refusal; every other refusal belongs to another row. A switch,
// because the refusal codes are snake_case and an object keyed by them fights `useNamingConvention`.
function ownerVerdictOfRefusal(refusal: ShareStartFailure["code"]): PreconditionVerdict {
  switch (refusal) {
    case "share_owner_unclaimed":
      return "refused";
    case "share_single_user":
    case "share_forward_header":
    case "share_oidc":
    case "relay_platform_unsupported":
    case "relay_binary_download_failed":
    case "relay_binary_checksum_mismatch":
      return "met";
    default:
      return assertNeverRefusal(refusal);
  }
}

function assertNeverRefusal(refusal: never): never {
  throw new Error(`ownerVerdictOfRefusal: unhandled share refusal ${JSON.stringify(refusal)}`);
}

function ownerVerdict(facts: ShareFactsView): PreconditionVerdict {
  if (modeVerdict(facts.mode) === "unmet") {
    return "waiting";
  }
  // A signed-in owner under `local` signed in with the owner password, so it is claimed unless the server said otherwise.
  return facts.refusal === null ? "met" : ownerVerdictOfRefusal(facts.refusal);
}

function seatingVerdict(facts: ShareFactsView): PreconditionVerdict {
  return facts.localMultiUser && facts.discreetLogin ? "met" : "unmet";
}

// Only a start downloads and checks the relay, so the row is known only after a press.
function relayVerdict(facts: ShareFactsView): PreconditionVerdict {
  return facts.refusal !== null && refusalRow(facts.refusal) === "relay" ? "refused" : "unchecked";
}

/** Every precondition row, in the order the server checks them. */
export function sharePreconditions(facts: ShareFactsView): readonly PreconditionRow[] {
  const verdicts: Record<SharePrecondition, PreconditionVerdict> = {
    mode: modeVerdict(facts.mode),
    owner: ownerVerdict(facts),
    seating: seatingVerdict(facts),
    relay: relayVerdict(facts),
  };
  return SHARE_PRECONDITIONS.map((id) => ({ id, verdict: verdicts[id] }));
}

/** True when no row holds the Start button. */
export function canStartSharing(rows: readonly PreconditionRow[]): boolean {
  return rows.every((row) => !VERDICT_BLOCKS_START[row.verdict]);
}

function isShareStartRefusal(reason: string): reason is ShareStartRefusal {
  return (SHARE_REFUSALS as readonly string[]).includes(reason) || (RELAY_BINARY_REFUSALS as readonly string[]).includes(reason);
}

/** The coded refusal off a `share.start` error, or null for any other failure (which the toast reports). */
export function shareStartFailure(error: unknown): ShareStartFailure | null {
  const reason = trpcErrorReason(error);
  if (reason === null || !isShareStartRefusal(reason)) {
    return null;
  }
  return { code: reason, message: error instanceof Error ? error.message : "" };
}

/** The last URL the relay was up at, and the change the owner has not dismissed yet. */
export interface ShareLinkMemory {
  readonly lastUrl: string | null;
  readonly changed: { readonly from: string; readonly to: string } | null;
}

export const EMPTY_SHARE_LINK_MEMORY: ShareLinkMemory = { lastUrl: null, changed: null };

/**
 * Folds one status read into the memory. Returns the same object when nothing changed, so a caller may set state
 * during render on identity. A relay that comes back up under another URL is a change, whatever happened between:
 * a restart, a stop and start, or a death.
 */
export function rememberShareLink(memory: ShareLinkMemory, relay: RelayStatus): ShareLinkMemory {
  if (relay.state !== "up" || relay.url === memory.lastUrl) {
    return memory;
  }
  if (memory.lastUrl === null) {
    return { lastUrl: relay.url, changed: memory.changed };
  }
  return { lastUrl: relay.url, changed: { from: memory.lastUrl, to: relay.url } };
}

/** The memory with the change notice dismissed. */
export function dismissLinkChange(memory: ShareLinkMemory): ShareLinkMemory {
  return memory.changed === null ? memory : { lastUrl: memory.lastUrl, changed: null };
}

/** What the card shows for the relay. `restarting` is a death until the new link is up, `stopped` one that gave up. */
export const SHARE_PHASES = ["off", "starting", "up", "restarting", "stopped"] as const;
type SharePhase = (typeof SHARE_PHASES)[number];

/** The relay as the card shows it: the phase, the link while up, and the death behind a restart or a stop. */
type ShareView =
  | { readonly phase: Extract<SharePhase, "off" | "starting"> }
  | { readonly phase: Extract<SharePhase, "up">; readonly url: string }
  | { readonly phase: Extract<SharePhase, "restarting" | "stopped">; readonly reason: RelayDownReason };

/**
 * Folds one relay read into what the card shows. A restart reads `restarting` from its death until its new link is
 * up, whether the poll caught the short `down` or the restart's own `starting`.
 */
export function shareView(relay: RelayStatus): ShareView {
  if (relay.state === "starting") {
    return relay.restartAfter === null ? { phase: "starting" } : { phase: "restarting", reason: relay.restartAfter };
  }
  if (relay.state === "up") {
    return { phase: "up", url: relay.url };
  }
  if (relay.state === "down") {
    return { phase: relay.restarting ? "restarting" : "stopped", reason: relay.reason };
  }
  // Only `off` is left; a new relay state fails this assignment until it is handled above.
  const off: { readonly state: "off" } = relay;
  return { phase: off.state };
}

// How often each state is read again: a transition fast, a live relay for its socket count, a settled one slowly.
const SETTLED_POLL_MS = 10_000;
const LIVE_POLL_MS = 5000;
const TRANSITION_POLL_MS = 1000;

const POLL_MS: Record<ShareState, (relay: RelayStatus) => number> = {
  off: () => SETTLED_POLL_MS,
  starting: () => TRANSITION_POLL_MS,
  up: () => LIVE_POLL_MS,
  down: (relay) => (relay.state === "down" && relay.restarting ? TRANSITION_POLL_MS : SETTLED_POLL_MS),
};

/** The `share.status` poll interval for the current state.
 *  Test-anchored module surface; tests call
 *  it directly. */
function sharePollMs(relay: RelayStatus): number {
  return POLL_MS[relay.state](relay);
}

// The IP certificate's poll: fast while an order runs, slowly once it settled.
const CERTIFICATE_POLL_MS: Record<IpCertificateState, number> = {
  off: SETTLED_POLL_MS,
  obtaining: TRANSITION_POLL_MS,
  active: SETTLED_POLL_MS,
  failed: SETTLED_POLL_MS,
};

/** The `share.status` poll interval: the faster of what the relay and the IP certificate each ask for. */
export function shareStatusPollMs(status: Pick<ShareStatus, "relay" | "certificate">): number {
  return Math.min(sharePollMs(status.relay), CERTIFICATE_POLL_MS[status.certificate.state]);
}

/** The offer form's values; a port is null while its field is empty. */

/** A fresh offer: no address, and the ports it suggests, 8443 for https and 8080 for the port-80 check. */
export const IP_CERTIFICATE_FORM_DEFAULTS: IpCertificateFormValues = { address: "", httpsPort: 8443, challengePort: 8080 };

// Each failure names a different fix: the challenge port the authority could not reach, the authority's own answer, the
// https port this server could not open, or a certificate that ran out after every renewal failed. The offer's port
// fields sit below the failure, so the guidance says "below" and names the port it tried.
/** What to change after a failed certificate, by the failure's code and the setting that failed. */
export function ipCertificateFailureGuidance(code: IpCertificateFailureCode, setting: Pick<IpCertificateSetting, "httpsPort" | "challengePort">): string {
  switch (code) {
    case "validation_failed":
      return `Let's Encrypt could not reach this server on port 80. On your router, forward port 80 to port ${String(setting.challengePort)} on this machine (the challenge port below), then try again.`;
    case "issuance_failed":
      return "Let's Encrypt did not issue the certificate. Wait a few minutes, then try again.";
    case "listener_failed":
      return `This server could not open https port ${String(setting.httpsPort)}. Pick a free port below, or stop whatever is using it, then try again.`;
    case "expired":
      return "The certificate ran out because every renewal failed. Check the port forwarding below, then get a new one.";
    default:
      throw new Error("Unreachable IP certificate failure code", { cause: code satisfies never });
  }
}

function isIpCertificateRefusal(reason: string): reason is IpCertificateRefusal {
  return (IP_CERTIFICATE_REFUSALS as readonly string[]).includes(reason);
}

/** The coded refusal off an enable error, or null for any other failure (which the toast reports). */
export function ipCertificateRefusal(error: unknown): IpCertificateRefusalView | null {
  const reason = trpcErrorReason(error);
  if (reason === null || !isIpCertificateRefusal(reason)) {
    return null;
  }
  return { message: error instanceof Error ? error.message : "" };
}
