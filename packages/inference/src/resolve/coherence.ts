// Which route a resolve's fields describe. A connection's `api` must be one of the row's routes' apis (the domain
// validates it on write, and it is re-checked here on resolve), and the task must be served by a route of the model's
// kind. `auto` takes the first route, in row order, that serves the kind. One connection is one server, one model, one
// key and one pin.
//
// On `auto` the resolver also offers every other route that carries the task, and on a pin every other route of the
// pinned api (`resolve/resolve-task.ts`); each turn is composed on them in row order to choose the one it is sent on
// (`route/select.ts`).

import type { ChatApi, ModelKind, ProviderDef, ProviderRoute, Task, UserConnection } from "@orb/contracts/inference";
import { CONNECTION_API_AUTO, routeTasks, taskSpeaksChatApi } from "@orb/contracts/inference";
import { ownText } from "#contract";
import { NO_PROVIDER_SECRETS, quotedText } from "#src/contract/sanitize.ts";
import { ProviderError } from "../contract/errors.ts";
import { connectionTasks } from "./policy.ts";

/** The route one resolve reads, and the chat protocol it is addressed by (`null` for a task no chat api
 *  reaches: an embedding, a rerank, an image-only row). */
export interface SelectedRoute {
  readonly route: ProviderRoute;
  readonly api: ChatApi | null;
}

// The first route serving any task of `kind`, in row order.
function firstServing(provider: ProviderDef, kind: ModelKind): ProviderRoute | undefined {
  const ofKind: readonly Task[] = connectionTasks(provider, kind);
  return provider.routes.find((route) => routeTasks(route).some((task) => ofKind.includes(task)));
}

/**
 * The route this connection's turn takes, for a model of `kind`. A non-chat kind reaches no chat api, so its
 * route is chosen by the task alone and `api` stays `null`. On a generation model the connection's pin picks the
 * first route, in row order, that speaks it and serves the kind; `auto` takes the first route that serves the kind.
 */
export function selectRoute(provider: ProviderDef, connection: UserConnection, kind: ModelKind): SelectedRoute {
  const ofKind: readonly Task[] = connectionTasks(provider, kind);
  const chatless = !ofKind.some(taskSpeaksChatApi);
  // A local const keeps the narrowing inside the `find` callback, which a property read does not.
  const pinned = connection.api;
  if (pinned !== CONNECTION_API_AUTO) {
    if (chatless) {
      const route = firstServing(provider, kind);
      if (route === undefined) {
        throw noRoute(provider, kind);
      }
      return { route, api: null };
    }
    // A pin names an api, not a route: the first route of it that serves the kind leads, and the resolver offers its
    // other routes of that api beside it.
    const speaking = provider.routes.filter((candidate) => candidate.apis.includes(pinned));
    const route = speaking.find((candidate) => routeTasks(candidate).some((task) => ofKind.includes(task))) ?? speaking[0];
    if (route === undefined) {
      throw new ProviderError({
        kind: "invalid",
        retryable: false,
        message: ownText`connection "${quotedText(connection.label, NO_PROVIDER_SECRETS)}" names api "${connection.api}", which provider "${provider.id}" does not speak`,
      });
    }
    return { route, api: pinned };
  }
  const route = firstServing(provider, kind);
  if (route === undefined) {
    throw noRoute(provider, kind);
  }
  const api = chatless ? null : route.apis[0];
  if (api === undefined) {
    throw new ProviderError({ kind: "invalid", retryable: false, message: ownText`provider "${provider.id}" speaks no chat api` });
  }
  return { route, api };
}

function noRoute(provider: ProviderDef, kind: ModelKind): ProviderError {
  return new ProviderError({
    kind: "invalid",
    retryable: false,
    message: ownText`provider "${provider.id}" has no route serving a ${kind} task`,
  });
}
