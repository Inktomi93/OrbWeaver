import type { Principal, RequestPrincipal } from "@orb/contracts/identity";
import type {
  AdminProviderPatch,
  ConnectionApi,
  ConnectionTransportDoc,
  DeclaredCapability,
  FactsReach,
  ModelCheck,
  PromptCacheSettings,
  ProviderDef,
  ProviderId,
  ResolveTaskParams as ResolveAuthority,
  ResolveChatCapabilityParams,
  RoutableTask,
  ServerFactFix,
  Task,
} from "@orb/contracts/inference";
import type { WordEntry } from "@orb/contracts/word-lists";
import type { Db } from "@orb/db";
import type { InferenceRuntime, ResolveArgs } from "@orb/inference";
import type { AutomationRuleId, ConnectionBindingId, LookupText, PluginId, UserConnectionId, UserCredentialId } from "@orb/kit/ids";
import type { Clock } from "@orb/kit/time";

/** `resolve`: the task's resolution, typed by the task it names, so a caller reads `Resolved<T>` with no cast. */
export type ResolveTaskParams<T extends Task = Task> = ResolveAuthority & { readonly task: T } & Pick<ResolveArgs, "signal">;

// domain/connection/contract/params — every verb's *Params, declared ONCE (§7.4). The acting `principal`
// (resolved at the entry seam) scopes every read and write to its own rows; connection NEVER reads the `users`
// table (no-direct-users-read). The cross-boundary shapes (`UserConnection`, `ConnectionBinding`, `Task`,
// `RoutableTask`, the capability schemas) live in `@orb/contracts/inference`; the verb wrappers live here.

interface ActorParams {
  readonly principal: Principal;
}

/** `tokenizeWords` — the words a logit-bias editor holds, tokenized on the same target `resolveChatCapability` reads. */
export interface TokenizeWordsParams extends ResolveChatCapabilityParams {
  readonly words: readonly string[];
  readonly signal: AbortSignal;
}

/** `wordStatus` — the word-list entries the library's status pane shows, asked of the Chat role's connection. */
export interface WordStatusParams extends ActorParams {
  readonly entries: readonly WordEntry[];
  readonly signal: AbortSignal;
}

export interface ListConnectionsParams extends ActorParams {}

export interface GetConnectionParams extends ActorParams {
  readonly connectionId: UserConnectionId;
}

/** A capability read, reaching the server as far as `reach` goes. */
export interface ConnectionCapabilitiesParams extends GetConnectionParams {
  readonly signal: AbortSignal;
  readonly reach: FactsReach;
}

/** `resolveExplain` — the resolver's own per-fact record for one task on this caller's own row. */
export interface ConnectionExplainParams extends GetConnectionParams {
  readonly task: Task;
  readonly signal: AbortSignal;
}

/** The writable fields of a connection row (everything but id / owner / timestamps). */
export interface ConnectionFields {
  readonly label?: string | undefined;
  readonly providerId: LookupText<ProviderId>;
  readonly credentialId: UserCredentialId | null;
  readonly baseUrl: string | null;
  /** Provider-owned foreign id: open vocabulary, normalized and branded by `modelIdSchema` at the verb. */
  readonly model: string;
  readonly api?: ConnectionApi | undefined;
  readonly declared?: DeclaredCapability | null | undefined;
  readonly transport?: ConnectionTransportDoc | null | undefined;
  readonly modelCheck?: ModelCheck | undefined;
  readonly allowBackground?: boolean | undefined;
  readonly promptCache?: PromptCacheSettings | null | undefined;
}

export interface CreateConnectionParams extends ActorParams, ConnectionFields {}

/** A FIELD-WISE patch (ground5 M6 — never a GET→whole-blob PUT): only the keys present are written; a JSON
 *  column is replaced as a whole document when its key is present. */
export interface UpdateConnectionParams extends ActorParams {
  readonly connectionId: UserConnectionId;
  readonly patch: { readonly [K in keyof ConnectionFields]?: ConnectionFields[K] | undefined };
}

/** `applyServerFix` — save on the caller's own connection the fix a refused turn offered. */
export interface ApplyServerFixParams extends ActorParams {
  readonly connectionId: UserConnectionId;
  readonly fix: ServerFactFix;
  readonly signal: AbortSignal;
}

export interface RemoveConnectionParams extends ActorParams {
  readonly connectionId: UserConnectionId;
}

/** The actor a binding belongs to, from the caller's side: absent ⇒ the caller's own `user` bindings. */
export type BindingActorInput =
  | { readonly kind: "automation-rule"; readonly ruleId: AutomationRuleId }
  | { readonly kind: "plugin-grant"; readonly pluginId: PluginId };

export interface ListBindingsParams extends ActorParams {
  readonly actor?: BindingActorInput | undefined;
  readonly signal: AbortSignal;
}

/** `setBinding` — point ONE routable task at a connection (or clear it with `null`). */
export interface SetBindingParams extends ActorParams {
  readonly task: RoutableTask;
  readonly connectionId: UserConnectionId | null;
  readonly actor?: BindingActorInput | undefined;
}

/** The caller's own pending embedder change, previewed before it is written: re-pointing a role at a row (or
 *  clearing it), patching a row's fields, or using a row for everything it can serve. */
export type EmbedSpaceChange =
  | { readonly kind: "bind"; readonly task: RoutableTask; readonly connectionId: UserConnectionId | null }
  | { readonly kind: "update"; readonly connectionId: UserConnectionId; readonly patch: UpdateConnectionParams["patch"] }
  | { readonly kind: "everywhere"; readonly connectionId: UserConnectionId };

export interface PreviewEmbedSpaceChangeParams extends ActorParams {
  /** The preview proves each target's width on the caller's own account. */
  readonly principal: RequestPrincipal;
  readonly change: EmbedSpaceChange;
  readonly signal: AbortSignal;
}

/** `useForEverything` — write every compatible `user` binding for a row at once (§5.3a, the 90% case). */
export interface UseForEverythingParams extends ActorParams {
  readonly connectionId: UserConnectionId;
}

export interface CatalogModelsParams extends ActorParams {
  readonly connectionId: UserConnectionId;
  readonly signal: AbortSignal;
}

/** `draftCatalogModels` — the add dialog's model list BEFORE the row exists: the provider it is authoring, the
 *  key (a credential it already saved, the caller's, or the raw key still in the form), and an endpoint row's own
 *  server, dialed SERVER-SIDE because a browser cannot reach a user's loopback box. Judged by the same rules as
 *  `create`, so a draft that lists is a draft that saves. A saved key opens under THIS provider id, the one it
 *  was sealed for. */
export interface DraftCatalogModelsParams extends ActorParams {
  readonly signal: AbortSignal;
  readonly providerId: LookupText<ProviderId>;
  readonly credentialId?: UserCredentialId | undefined;
  readonly key?: string | undefined;
  readonly baseUrl?: string | undefined;
  readonly headers?: Readonly<Record<string, string>> | undefined;
  /** The protocols the draft's server answers and the server type it names, as `create` takes them. */
  readonly declared?: Pick<DeclaredCapability, "ownRoutes" | "serverType"> | undefined;
  /** The model the draft would run: behind a model proxy the server is a per-model fact, so the list names it for this one. */
  readonly model?: string | undefined;
}

export interface RefreshCatalogParams {
  readonly providerId: ProviderId;
}

export interface ConnectionDiagnosticParams extends ActorParams {
  readonly connectionId: UserConnectionId;
  readonly signal: AbortSignal;
}

export interface ProvidersAvailableParams extends ActorParams {}

export interface RegisterPluginProvidersParams {
  readonly rows: readonly unknown[];
  readonly pluginId: PluginId;
  readonly pluginName: string;
}

export interface DropPluginProvidersParams {
  readonly pluginId: PluginId;
}

export interface ListAdminProvidersParams extends ActorParams {}

export interface CreateAdminProviderParams extends ActorParams {
  readonly provider: ProviderDef;
}

export interface UpdateAdminProviderParams extends ActorParams {
  readonly providerId: ProviderId;
  readonly patch: AdminProviderPatch;
}

export interface RemoveAdminProviderParams extends ActorParams {
  readonly providerId: ProviderId;
}

/** `checkDraft` — an agent's draft as it wrote it: unparsed, so the verb's own schema refuses what does not fit. */
export interface CheckConnectionDraftParams extends ActorParams {
  readonly draft: unknown;
}

export interface AgentConnectionCatalogParams extends ActorParams {}

/** The local-light convenience seed's deps (inference program §7.2) — the db + clock + the two id minters, and the
 *  runtime's task read, which decides every task the seed binds a row to. */
export interface LocalLightSeedDeps {
  readonly db: Db;
  readonly now: Clock;
  readonly newConnectionId: () => UserConnectionId;
  readonly newBindingId: () => ConnectionBindingId;
  readonly modelTasks: InferenceRuntime["modelTasks"];
}
