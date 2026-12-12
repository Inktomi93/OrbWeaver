// The one narrowing from a folded route to the wire address its backend reads (`WireAddress`). Each wire and each chat
// protocol has a row here, so a new member fails `tsc` until it says how its address is built. A route that names a chat
// protocol takes the protocol's wire: the provider schema holds every route's apis to its wire's row. An HTTP wire's
// address always carries the server URL its backend dials; a route that has none is refused here, once.

import type { ChatApi, Dialect, ProviderId, Task, Wire, WireOfApi, WiresServing } from "@orb/contracts/inference";
import { TASK_DEFS, WIRE_DEFS } from "@orb/contracts/inference";
import { ownText } from "#contract";
import { ProviderError } from "../contract/errors.ts";
import type { AddressOn, WireAddress } from "../contract/resolved.ts";

/** What the fold states about one route, before it is narrowed to its wire. */
export interface FoldedAddress {
  readonly wire: Wire;
  readonly api: ChatApi | null;
  readonly dialect: Dialect;
  readonly baseUrl: string | null;
}

/** A row whose HTTP route names no server: it can carry no request, so the resolve refuses it as that row's own
 *  state, and a reader of many rows reports it unavailable rather than failing the list. */
export class NoServerUrlError extends ProviderError {
  constructor(providerId: ProviderId) {
    super({ kind: "invalid", retryable: false, message: ownText`the ${providerId} route has no server URL` });
    this.name = "NoServerUrlError";
  }
}

// The route's server URL, which every HTTP wire dials.
function serverUrl(folded: FoldedAddress, providerId: ProviderId): string {
  if (folded.baseUrl === null) {
    throw new NoServerUrlError(providerId);
  }
  return folded.baseUrl;
}

type AddressOf<W extends Wire> = (folded: FoldedAddress, providerId: ProviderId) => WireAddress<W, Task>;

const API_ADDRESS: { readonly [A in ChatApi]: AddressOf<WireOfApi<A>> } = {
  "chat-completions": (folded, providerId) => ({
    wire: "openai-compat",
    api: "chat-completions",
    dialect: folded.dialect,
    baseUrl: serverUrl(folded, providerId),
  }),
  responses: (folded, providerId) => ({ wire: "openai-compat", api: "responses", dialect: folded.dialect, baseUrl: serverUrl(folded, providerId) }),
  "anthropic-messages": (folded, providerId) => ({
    wire: "anthropic-messages",
    api: "anthropic-messages",
    dialect: folded.dialect,
    baseUrl: serverUrl(folded, providerId),
  }),
  "google-generative-ai": (folded, providerId) => ({
    wire: "google-generative-ai",
    api: "google-generative-ai",
    dialect: folded.dialect,
    baseUrl: serverUrl(folded, providerId),
  }),
  "agent-sdk": (folded) => ({ wire: "agent-sdk", api: "agent-sdk", dialect: folded.dialect, baseUrl: null }),
};

// A route that names no chat protocol: an embedder's, a reranker's, an image model's.
const WIRE_ADDRESS: { readonly [W in Wire]: AddressOf<W> } = {
  "openai-compat": (folded, providerId) => ({ wire: "openai-compat", api: null, dialect: folded.dialect, baseUrl: serverUrl(folded, providerId) }),
  "anthropic-messages": (folded, providerId) => ({ wire: "anthropic-messages", api: null, dialect: folded.dialect, baseUrl: serverUrl(folded, providerId) }),
  "google-generative-ai": (folded, providerId) => ({
    wire: "google-generative-ai",
    api: null,
    dialect: folded.dialect,
    baseUrl: serverUrl(folded, providerId),
  }),
  "agent-sdk": (folded) => ({ wire: "agent-sdk", api: null, dialect: folded.dialect, baseUrl: null }),
  "local-light": (folded) => ({ wire: "local-light", api: null, dialect: folded.dialect, baseUrl: null }),
};

// Whether `address` can carry `task`: its wire's backend implements the task, and a task a chat api carries has one.
function carriesTask<T extends Task>(address: AddressOn<Wire, Task>, task: T): address is AddressOn<WiresServing<T>, T> {
  return WIRE_DEFS[address.wire].serves.includes(task) && (!TASK_DEFS[task].chatApi || address.api !== null);
}

/** The wire address of a folded route that carries `task`. A route that cannot is refused: the resolver only folds the
 *  routes the row serves the task on, so this is the type's proof of that, not a branch a caller meets. */
export function routeAddress<T extends Task>(folded: FoldedAddress, task: T, providerId: ProviderId): AddressOn<WiresServing<T>, T> {
  const address = folded.api === null ? WIRE_ADDRESS[folded.wire](folded, providerId) : API_ADDRESS[folded.api](folded, providerId);
  if (!carriesTask(address, task)) {
    const named: Task = task;
    throw new ProviderError({
      kind: "forbidden",
      retryable: false,
      message: ownText`the ${providerId} route on ${address.wire} cannot carry "${named}"`,
    });
  }
  return address;
}
