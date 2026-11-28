// The composer's next-turn line: why the next reply in this room cannot run, when it cannot. A turn resolves
// the room HOST's chat role (the frozen host seat funds it), so only a host viewer's own chat-role read can
// fail for the viewer; a room that can reply is a state with no sentence (the chat page names no model). A room whose own read
// failed cannot reply either: nothing sent into it would show, so the send gate refuses it under its own cause.

import { CRED_REVOKED_REASONS, REVOKED_KEY_CAUSES } from "@orb/contracts/credentials";
import type { ResolvedConnectionView } from "@orb/contracts/inference";
import type { SendRefusalCause, SendRefusalKey } from "#lib";
import { ADD_CONNECTION_DOOR, ADD_CONNECTION_PATH, CHAT_ROLE_DOOR, MODEL_ROLES_PATH, ROOM_READ_FAILED_CAUSE, SEND_CHECK_FAILED_COPY } from "#lib";
import type { CreditConnections } from "./swipe-attribution.ts";

/** What the line can know. Each value field is `undefined` until its read settles; each `…Failed` flag says
 *  that read settled as an error. */
export interface NextTurnInputs {
  readonly viewerIsHost: boolean | undefined;
  /** The room's pre-send verdict: `null` = serveable, a cause = refused, `undefined` = unresolved. A failed room read is the
   *  cause `room-read-failed`, so the host question stays unknown. */
  readonly availabilityCause: SendRefusalCause | null | undefined;
  /** The verdict read settled as an error: no cause exists, and the room's ability to reply is unknown. */
  readonly availabilityFailed: boolean;
  /** The host viewer's own chat-role resolution (`connection.resolveChatCapability`). */
  readonly resolved: Pick<ResolvedConnectionView, "connectionId" | "providerId" | "model"> | undefined;
  readonly resolveFailed: boolean;
  readonly connections: CreditConnections;
}

/** The line's states: a named connection, a read still settling, no chat connection set, or a failed read. */
const NEXT_TURN_STATES = ["named", "checking", "unset", "failed"] as const;
type NextTurnState = (typeof NEXT_TURN_STATES)[number];

// A door after the line's sentence: `lead` is prose, `label` is the control, and `sub` + `setting` name the
// Settings → Connections leaf it lands on.
interface NextTurnDoor {
  readonly lead: string;
  readonly label: string;
  readonly sub: string;
  readonly setting: string;
}

/** A refusal the line states: its sentence, and the Settings door when the viewer can fix it there. */
export interface NextTurnRefusal {
  readonly state: Exclude<NextTurnState, "named" | "checking">;
  readonly text: string;
  readonly door: NextTurnDoor | undefined;
}

/** The line's state, with a sentence only for a refusal: a room that can reply, or is still being checked,
 *  says nothing. */
type NextTurnLine = NextTurnRefusal | { readonly state: Extract<NextTurnState, "named" | "checking"> };

const NAMED: NextTurnLine = { state: "named" };
const CHECKING: NextTurnLine = { state: "checking" };
const FAILED: NextTurnLine = { state: "failed", text: "Next reply: the connection couldn't be checked.", door: undefined };
const AVAILABILITY_FAILED_LINE: NextTurnLine = { state: "failed", text: SEND_CHECK_FAILED_COPY, door: undefined };
const ROOM_READ_FAILED_LINE: NextTurnLine = {
  state: "failed",
  text: "Next reply: this conversation didn't load, so nothing can be sent yet.",
  door: undefined,
};
// The addresses come from `#lib`, which the Connections nav reads too: a feature never imports another's nav.
const MODEL_ROLES_DOOR: NextTurnDoor = {
  lead: "Choose one in",
  label: MODEL_ROLES_PATH.leaf,
  sub: CHAT_ROLE_DOOR.sub,
  setting: CHAT_ROLE_DOOR.setting,
};
const ADD_CONNECTION_LINE_DOOR: NextTurnDoor = {
  lead: "Open",
  label: ADD_CONNECTION_PATH.leaf,
  sub: ADD_CONNECTION_DOOR.sub,
  setting: ADD_CONNECTION_DOOR.setting,
};

/** Whether the viewer's loaded list holds no connection that can serve chat. The Chat picker in Model roles
 *  offers only chat-capable rows, so this is where the only fix is adding one; built-in embedding rows do not
 *  count. False while the list is unloaded, so a pending read never claims the add flow. */
function lacksChatConnection({ rows }: CreditConnections): boolean {
  return rows !== undefined && !rows.some((row) => row.tasks.includes("chat"));
}

/**
 * The composer's refusal key for a refused send: the host-side `no-chat-connection` split of `no-connection`
 * on the same predicate the line's door uses, so the tooltips and the line point at the same fix. A member reads
 * a revoked key on the host's connection as the host's to fix, never as a key of their own, whatever revoked it.
 */
export function sendRefusalKey(cause: SendRefusalCause, viewerIsHost: boolean | undefined, connections: CreditConnections): SendRefusalKey {
  if (CRED_REVOKED_REASONS.some((reason) => REVOKED_KEY_CAUSES[reason] === cause)) {
    return viewerIsHost === false ? "host-key-revoked" : cause;
  }
  if (cause !== "no-connection") {
    return cause;
  }
  if (viewerIsHost === false) {
    return "host-no-chat-connection";
  }
  return viewerIsHost === true && lacksChatConnection(connections) ? "no-chat-connection" : cause;
}

// While the list loads there is no door: a door that swaps under the pointer is worse than a late one.
function hostUnsetLine(connections: CreditConnections): NextTurnLine {
  if (lacksChatConnection(connections)) {
    return { state: "unset", text: "Next reply: none of your connections can chat yet.", door: ADD_CONNECTION_LINE_DOOR };
  }
  const door = connections.rows === undefined && !connections.failed ? undefined : MODEL_ROLES_DOOR;
  return { state: "unset", text: "Next reply: no chat connection is set.", door };
}

/**
 * Whether the line states this send refusal. For such a cause the line is the room's one statement of it,
 * so the composer's refusal line stands down and its disabled controls are described by the line.
 */
export function nextTurnStatesRefusal(cause: SendRefusalCause | null | undefined): cause is "no-connection" | typeof ROOM_READ_FAILED_CAUSE {
  return cause === "no-connection" || cause === ROOM_READ_FAILED_CAUSE;
}

/** Whether the line's chat-role read may fire: a host viewer, in a room whose verdict has settled without the
 *  `no-connection` refusal, which that read would only answer with a `BAD_REQUEST`. A failed verdict read never fires
 *  it: the line states that failure itself, so the role could not change what it says. */
export function nextTurnReadsChatRole(viewerIsHost: boolean | undefined, cause: SendRefusalCause | null | undefined): boolean {
  return viewerIsHost === true && cause !== undefined && !nextTurnStatesRefusal(cause);
}

function hostLine(inputs: NextTurnInputs): NextTurnLine {
  if (inputs.resolved !== undefined) {
    return NAMED;
  }
  return inputs.resolveFailed ? FAILED : CHECKING;
}

/** The refusal the line states, or `undefined` for a room that can reply or is still being checked. */
export function lineRefusal(line: NextTurnLine): NextTurnRefusal | undefined {
  return "text" in line ? line : undefined;
}

/** The line for the room as the viewer sees it. */
export function nextTurnLine(inputs: NextTurnInputs): NextTurnLine {
  if (inputs.availabilityCause === ROOM_READ_FAILED_CAUSE) {
    return ROOM_READ_FAILED_LINE;
  }
  if (nextTurnStatesRefusal(inputs.availabilityCause)) {
    // Only a known host can fix this in their own settings; an unknown viewer may be a member.
    if (inputs.viewerIsHost === true) {
      return hostUnsetLine(inputs.connections);
    }
    return inputs.viewerIsHost === false
      ? { state: "unset", text: "Next reply: the host has no chat connection set.", door: undefined }
      : { state: "unset", text: "Next reply: this chat has no chat connection set.", door: undefined };
  }
  if (inputs.availabilityFailed) {
    return AVAILABILITY_FAILED_LINE;
  }
  if (inputs.viewerIsHost === undefined) {
    return CHECKING;
  }
  return inputs.viewerIsHost ? hostLine(inputs) : NAMED;
}
