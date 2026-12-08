// Where a connection write's refusal lands and what it says, keyed on the refusal code the connection verbs send
// (`CONNECTION_OP_CODES`). A field refusal goes on the field that holds the fix; a binding refusal goes on the role or
// plugin row that asked. A code another surface says (the URL pair, the embedder, the admin provider form) is named in the
// write table with that surface, so every code is placed somewhere.

import { CONNECTION_OP_CODES } from "@orb/contracts/inference";
import {
  BUDDY_DISABLED_REFUSAL,
  BUDDY_NOT_HATCHED_REFUSAL,
  BUDDY_OFF_REFUSAL,
  DECLARED_PARAM_REFUSAL_REASON,
  DECLARED_PARAM_REFUSAL_STEP,
  DECLARED_ROUTE_REFUSAL_REASON,
  DECLARED_ROUTE_REFUSAL_STEP,
  SAMPLER_KEY_REFUSAL_REASON,
  SAMPLER_KEY_REFUSAL_STEP,
} from "./connection-refusal-words.ts";
import { embedRefusalOf } from "./embedder-rebuild.ts";
import { trpcErrorReason } from "./trpc-error-reason.ts";

const CONNECTION_REFUSAL_TARGETS = ["label", "provider", "api", "baseUrl", "model", "credential", "route", "connection"] as const;

/** The field of a connection form or editor a refusal belongs on; `route` for a statement in the connection's declaration
 *  only the editor writes (a route, a server parameter, a sampler's sent-as name); `connection` when no one field holds the
 *  fix. */
export type ConnectionRefusalTarget = (typeof CONNECTION_REFUSAL_TARGETS)[number];

export interface ConnectionFieldRefusal {
  readonly target: ConnectionRefusalTarget;
  /** What is wrong, with no step to take: the editor restores the saved value, so it has nothing to ask the person to do. */
  readonly reason: string;
  /** The add form's line: the reason, then the step it can take. */
  readonly copy: string;
}

function fieldRefusal(target: ConnectionRefusalTarget, reason: string, step?: string): ConnectionFieldRefusal {
  return { target, reason, copy: step === undefined ? `${reason}.` : `${reason}. ${step}` };
}

/** What a surface knows about the connection it wrote that the refusal code does not say. */
interface ConnectionRefusalContext {
  /** Whether the provider is the user's own server, which needs a Server URL, rather than a hosted one, which takes none. */
  readonly ownServer: boolean;
}

type ConnectionOpCodeName = keyof typeof CONNECTION_OP_CODES;

/** The reader that says a code this one leaves alone: a role or plugin binding's (`connectionBindingRefusalOf`), the
 *  Server URL check's (the add form and the admin provider form), the embedder's (`embedRefusalOf`), the admin provider
 *  form's, or the preset's role read. */
const SAID_ELSEWHERE = ["binding", "server-url", "embedder", "admin-provider", "role-read"] as const;
type SaidElsewhere = (typeof SAID_ELSEWHERE)[number];

/** Every connection refusal code: what a connection write's refusal says, or the reader that says it instead. Total, so a
 *  new code is a compile error here until someone decides where it is said. */
const CONNECTION_WRITE_REFUSALS = {
  notFound: () => fieldRefusal("connection", "That connection is gone", "Pick another one from Connections"),
  labelEmpty: () => fieldRefusal("label", "A connection needs a name", "Type one"),
  providerUnknown: () => fieldRefusal("provider", "That provider isn't available", "Pick another one"),
  apiIncoherent: () => fieldRefusal("api", "This provider doesn't speak that protocol", "Pick one from its list, or leave it on Auto"),
  declaredRouteIncoherent: () => fieldRefusal("route", DECLARED_ROUTE_REFUSAL_REASON, DECLARED_ROUTE_REFUSAL_STEP),
  declaredParamRefused: () => fieldRefusal("route", DECLARED_PARAM_REFUSAL_REASON, DECLARED_PARAM_REFUSAL_STEP),
  samplerKeyRefused: () => fieldRefusal("route", SAMPLER_KEY_REFUSAL_REASON, SAMPLER_KEY_REFUSAL_STEP),
  baseUrlShape: (context) => {
    if (context === undefined) {
      return fieldRefusal("baseUrl", "The Server URL doesn't fit this provider. A hosted provider takes none, and your own server needs one");
    }
    return context.ownServer
      ? fieldRefusal("baseUrl", "Your own server needs a Server URL", "Type the address it listens on")
      : fieldRefusal("baseUrl", "A hosted provider takes no Server URL", "Leave it empty");
  },
  baseUrlInvalid: "server-url",
  baseUrlRefused: "server-url",
  modelNotInCatalog: () => fieldRefusal("model", "This provider doesn't run that model", "Pick one from its list"),
  modelIdShape: () => fieldRefusal("model", "This provider loads Hugging Face models by their owner/repo id, not a path or a link", "Type that id"),
  credentialForeign: () => fieldRefusal("credential", "That saved key is no longer available", "Pick another key, or paste a new one"),
  credentialProviderMismatch: () =>
    fieldRefusal("credential", "That saved key belongs to another provider", "Pick a key saved for this one, or paste a new one"),
  backgroundRefused: "binding",
  actorForeign: "binding",
  actorTaskUnrouted: "binding",
  taskUnservable: () => fieldRefusal("model", "A connection needs a model", "Pick one from the list or type its id"),
  buddyDisabled: "binding",
  buddyOff: "binding",
  buddyNotHatched: "binding",
  windowGuessed: "binding",
  embedWidthUnmakeable: "embedder",
  embedUnreachable: "embedder",
  embedAuth: "embedder",
  roleModelUnset: "role-read",
  providerIdReserved: "admin-provider",
  providerIdTaken: "admin-provider",
  providerIdInUse: "admin-provider",
  providerNotAdminRow: "admin-provider",
  providerRowInvalid: "admin-provider",
  providerRouteMissing: "admin-provider",
  providerLabelSeparator: "admin-provider",
} as const satisfies Record<ConnectionOpCodeName, ((context: ConnectionRefusalContext | undefined) => ConnectionFieldRefusal) | SaidElsewhere>;

const CONNECTION_OP_CODE_NAMES = Object.keys(CONNECTION_OP_CODES).filter((name): name is ConnectionOpCodeName => Object.hasOwn(CONNECTION_OP_CODES, name));

/** A refused connection create or update, or `null` for any other failure. With the provider's kind known, a refused
 *  Server URL names the one case that applies. */
export function connectionFieldRefusalOf(error: unknown, context?: ConnectionRefusalContext): ConnectionFieldRefusal | null {
  const reason = trpcErrorReason(error);
  const name = CONNECTION_OP_CODE_NAMES.find((code) => CONNECTION_OP_CODES[code] === reason);
  const said = name === undefined ? undefined : CONNECTION_WRITE_REFUSALS[name];
  return typeof said === "function" ? said(context) : null;
}

/** What the editor calls each field it restores, in the sentence that says the saved value was kept. */
const RESTORED_FIELD_NAMES = { label: "name", baseUrl: "Server URL", model: "model" } as const satisfies Partial<Record<ConnectionRefusalTarget, string>>;

/** What the editor says when a required field was emptied: nothing was written, and the saved value stands. */
export function clearedFieldLine(target: Extract<ConnectionRefusalTarget, keyof typeof RESTORED_FIELD_NAMES>): string {
  return `A connection needs a ${RESTORED_FIELD_NAMES[target]}. Kept the saved ${RESTORED_FIELD_NAMES[target]}.`;
}

const EDITOR_PLACED_TARGETS = ["label", "baseUrl", "model"] as const satisfies readonly ConnectionRefusalTarget[];

/** Whether the editor holds a control for the refusal's target, so the refusal is said under that field. */
export function editorPlacesRefusal(target: ConnectionRefusalTarget): boolean {
  return EDITOR_PLACED_TARGETS.some((placed) => placed === target);
}

/** The toast for a failed connection update: an embedder refusal is said under the row that made it, a refusal the
 *  write names says its own words, and any other failure is `fallback`. A name, Server URL or model refusal is toasted
 *  too: the editor that places it on a field declares its line, and the toast skips a failure only while that line
 *  shows, so a consumer with no such line (or an editor closed before the failure landed) still says it. */
export function connectionUpdateToast(fallback: string): (error: unknown) => string | null {
  return (error) => (embedRefusalOf(error) === null ? (connectionFieldRefusalOf(error)?.copy ?? fallback) : null);
}

/** What the editor says for a refusal. A refused field was dropped for the saved value, so its line quotes the draft, gives
 *  the reason and says the saved value was kept, never an instruction to type again; a target the editor has no control for
 *  gives the step the editor can take. */
export function connectionEditorRefusalLine(refusal: ConnectionFieldRefusal, draft: string | null): string {
  switch (refusal.target) {
    case "label":
    case "baseUrl":
    case "model":
      return `${draft === null ? "" : `"${draft}" wasn't saved: `}${refusal.reason}. Kept the saved ${RESTORED_FIELD_NAMES[refusal.target]}.`;
    case "provider":
      return "That provider isn't available. To use a different one, add a new connection.";
    case "api":
      return "This provider doesn't speak that protocol. To use another one, add a new connection.";
    case "credential":
      return "This connection's saved key is no longer available. Replace it under Saved keys.";
    case "route":
    case "connection":
      return refusal.copy;
    default:
      throw new Error("Unreachable connection refusal target", { cause: refusal.target satisfies never });
  }
}

/** The door a surface beside a refused binding offers when the fix is the picked connection's context window. */
export const SET_CONTEXT_WINDOW_NAME = "Set the context window";

/** Whether a binding was refused because the picked connection's window is a guess, so its fix is that connection's
 *  context window row. */
export function refusesGuessedWindow(error: unknown): boolean {
  return trpcErrorReason(error) === CONNECTION_OP_CODES.windowGuessed;
}

/** A refused role or plugin binding, said for the role it concerns (`subject`, such as "Chat"), or `null` for any other
 *  failure. `picked` names the connection that was chosen, for a caller that knows it; the picker has rolled back to the
 *  bound one, so "That connection" would point at nothing on screen. */
export function connectionBindingRefusalOf(error: unknown, subject: string, picked?: string): string | null {
  const reason = trpcErrorReason(error);
  if (reason === CONNECTION_OP_CODES.notFound) {
    return `That connection is gone. Pick another for ${subject}.`;
  }
  if (reason === CONNECTION_OP_CODES.taskUnservable) {
    return `${picked ?? "That connection"} can't do ${subject}. Pick another one.`;
  }
  if (reason === CONNECTION_OP_CODES.backgroundRefused) {
    return `${picked ?? "That connection"} doesn't allow background work, which ${subject} needs. Turn it on, or pick another one.`;
  }
  if (reason === CONNECTION_OP_CODES.buddyNotHatched) {
    return BUDDY_NOT_HATCHED_REFUSAL;
  }
  if (reason === CONNECTION_OP_CODES.buddyDisabled) {
    return BUDDY_DISABLED_REFUSAL;
  }
  if (reason === CONNECTION_OP_CODES.buddyOff) {
    return BUDDY_OFF_REFUSAL;
  }
  if (reason === CONNECTION_OP_CODES.windowGuessed) {
    return `${picked ?? "That connection"} doesn't state its context window, so the familiar would guess it and compact after every read. Set the window on that connection, or pick another model.`;
  }
  return reason === CONNECTION_OP_CODES.actorTaskUnrouted ? `This no longer uses ${subject}. Reload the page to see what it uses.` : null;
}
