// The column rules a connection's create and update both pass: the model id, its catalog, the row's `api`, and the
// re-validated update patch. A substrate home, so the embed-space preview judges a patch the way `update` writes it.

import type { ConnectionApi, DeclaredCapability, ModelCheck, ProviderDef, UserConnection } from "@orb/contracts/inference";
import {
  borrowedRoutes,
  CONNECTION_OP_CODES,
  connectionApiAllowed,
  declaredCapabilitySchema,
  declaredRouteKeysOf,
  modelIdSchema,
  sameDeclaredRoute,
  serverTypeRowOf,
  withOwnRoutes,
} from "@orb/contracts/inference";
import { requiresHubModelId } from "@orb/inference";
import { DomainOperationError } from "@orb/kit/errors";
import type { ModelId, UserId } from "@orb/kit/ids";
import { isHubModelId } from "@orb/kit/ids";
import { stableStringify } from "@orb/kit/stable-stringify";
import type { ConnectionFields, UpdateConnectionParams } from "../contract/params.ts";
import type { ConnectionContext } from "../contract/service.ts";
import { requireBaseUrl, requireCredential, requireProvider } from "./admission.ts";
import { requireDeclaredParams, requireSamplerKeys } from "./declared-params.ts";
import { describeDeclaredRoute } from "./route-key.ts";

function requireLabel(raw: string): string {
  const label = raw.trim();
  if (label === "") {
    throw new DomainOperationError(CONNECTION_OP_CODES.labelEmpty, "a connection needs a name — type one, or keep the current name.");
  }
  return label;
}

export function requireModelId(raw: string): ModelId {
  const parsed = modelIdSchema.safeParse(raw);
  if (!parsed.success) {
    throw new DomainOperationError(CONNECTION_OP_CODES.taskUnservable, "a connection needs a model — pick one from the list or type its id.");
  }
  return parsed.data;
}

/** A `builtin` catalog is the closed set the in-process runtime can load, so an id outside it can only be a
 *  typo; a `url` catalog can lag its provider and admits any id (§7.4). A `local-light` id is still refused
 *  unless it is a Hub `owner/repo`, whatever the catalog: the in-process loader reads any other id as a path. */
export function requireCatalogModel(ctx: ConnectionContext, ownerId: UserId, provider: ProviderDef, model: ModelId): void {
  if (requiresHubModelId(provider) && !isHubModelId(model)) {
    throw new DomainOperationError(
      CONNECTION_OP_CODES.modelIdShape,
      `${provider.label} loads Hugging Face models only: use the model's "owner/repo" id, not a path or URL.`,
    );
  }
  const closed = ctx.runtime.catalogs.builtin(provider.id, ownerId);
  if (closed !== null && !closed.some((entry) => entry.id === model)) {
    throw new DomainOperationError(CONNECTION_OP_CODES.modelNotInCatalog, `${provider.label} does not run "${model}" — pick one of its listed models.`);
  }
}

export function requireApi(provider: ProviderDef, api: ConnectionApi): void {
  if (!connectionApiAllowed(provider, api)) {
    throw new DomainOperationError(CONNECTION_OP_CODES.apiIncoherent, `${provider.label} does not speak "${api}".`);
  }
}

/** A server's own routes and its type are the user's statement about the server at their URL, so only a row whose server
 *  is the connection's (`auth: endpoint`, Tier-3b-Providers §10) takes them; the route shape itself is the schema's. */
function requireOwnServer(provider: ProviderDef, declared: DeclaredCapability | null | undefined): void {
  const { ownRoutes, serverType } = declared ?? {};
  if ((ownRoutes !== undefined || serverType !== undefined) && provider.auth !== "endpoint") {
    throw new DomainOperationError(CONNECTION_OP_CODES.declaredRouteIncoherent, `${provider.label} is a hosted service; its routes are its own.`);
  }
  // A service caller hands the declaration over unparsed, so the route rules run here as well as at the wire's parse.
  const routes = declaredCapabilitySchema.shape.ownRoutes.safeParse(ownRoutes);
  if (!routes.success) {
    throw new DomainOperationError(CONNECTION_OP_CODES.declaredRouteIncoherent, routes.error.issues.map((issue) => issue.message).join("; "));
  }
  if (serverType !== undefined && serverTypeRowOf(serverType) === undefined) {
    throw new DomainOperationError(CONNECTION_OP_CODES.declaredRouteIncoherent, `"${serverType}" is not a server type a connection can pick.`);
  }
}

/** The declaration as it is written: a picked server type lends its routes when the connection states none of its own,
 *  so what the server answers is stored on the connection and detection never widens it. */
export function withPickedRoutes(declared: DeclaredCapability | null | undefined): DeclaredCapability | null | undefined {
  const row = declared?.serverType === undefined ? undefined : serverTypeRowOf(declared.serverType);
  if (declared === null || declared === undefined || declared.ownRoutes !== undefined || row === undefined) {
    return declared;
  }
  const ownRoutes = borrowedRoutes(row);
  return ownRoutes.length === 0 ? declared : { ...declared, ownRoutes };
}

/** A declaration states each route of the row at most once, and a new statement only for a key the row's resolve reads
 *  ({@link declaredRouteKeysOf}): a second or a stray entry would be a statement nothing reads. An entry the row stored
 *  before its route went (an admin edit, a plugin update, a provider change) passes unchanged, so the connection's
 *  next edit still saves and the statement holds again if the route returns; the editor names it and offers its
 *  removal. */
export function requireDeclaredRoutes(provider: ProviderDef, declared: DeclaredCapability | null | undefined, stored: DeclaredCapability | null): void {
  requireOwnServer(provider, declared);
  requireDeclaredParams(provider, declared);
  requireSamplerKeys(declared);
  const entries = declared?.routes ?? [];
  const keys = declaredRouteKeysOf(provider, declared);
  const storedEntries = new Set((stored?.routes ?? []).map(stableStringify));
  entries.forEach((entry, index) => {
    const { route } = entry;
    const readable = keys.some((key) => sameDeclaredRoute(key, route)) || storedEntries.has(stableStringify(entry));
    if (!readable) {
      throw new DomainOperationError(CONNECTION_OP_CODES.declaredRouteIncoherent, `${provider.label} has no route ${describeDeclaredRoute(route)}.`);
    }
    if (entries.findIndex((other) => sameDeclaredRoute(other.route, route)) !== index) {
      throw new DomainOperationError(CONNECTION_OP_CODES.declaredRouteIncoherent, `the route ${describeDeclaredRoute(route)} is stated twice.`);
    }
  });
}

/** A new model with no check of its own is `unchecked`: the stored answer was about the previous id. */
function modelCheckPatch(row: UserConnection, model: ModelId, modelCheck: ModelCheck | undefined): Pick<Partial<UserConnection>, "modelCheck"> {
  if (modelCheck !== undefined) {
    return { modelCheck };
  }
  return model === row.model ? {} : { modelCheck: "unchecked" };
}

/** A declared reranker window describes the model it was declared on, so a new model without a declaration of
 *  its own sheds it, on every route, as the seed's own move does; carried over, it could exceed the new model's
 *  positions. */
function declaredPatch(row: UserConnection, model: ModelId, declared: UpdateConnectionParams["patch"]["declared"]): Pick<Partial<UserConnection>, "declared"> {
  if (declared !== undefined) {
    return { declared };
  }
  const stated = row.declared;
  if (
    model === row.model ||
    stated === null ||
    !(stated.rerank !== undefined || stated.routes?.some((entry) => entry.capability?.rerank !== undefined) === true)
  ) {
    return {};
  }
  const { rerank: _earlierModelFacts, routes, ...kept } = stated;
  const keptRoutes = routes?.map(({ capability, ...entry }) => {
    const { rerank: _earlierRouteFacts, ...rest } = capability ?? {};
    return Object.keys(rest).length === 0 ? entry : { ...entry, capability: rest };
  });
  const next = { ...kept, ...(keptRoutes === undefined ? {} : { routes: keptRoutes }) };
  return { declared: Object.keys(next).length === 0 ? null : next };
}

interface PatchInput {
  readonly row: UserConnection;
  readonly patch: UpdateConnectionParams["patch"];
  readonly provider: ProviderDef;
  readonly credentialId: UserConnection["credentialId"];
  readonly baseUrl: UserConnection["baseUrl"];
  readonly model: ModelId;
  readonly declared: UpdateConnectionParams["patch"]["declared"];
}

/** The validated columns one writable field's patch contributes, and only when the patch names it: the row was read
 *  before the awaited checks, so writing an unnamed column back from it would revert a write that landed meanwhile. A
 *  field added to `ConnectionFields` fails `tsc` here until it names what it writes. */
const PATCH_COLUMNS = {
  label: ({ patch }, out) => {
    if (patch.label !== undefined) {
      out.label = requireLabel(patch.label);
    }
  },
  providerId: ({ patch, provider }, out) => {
    if (patch.providerId !== undefined) {
      out.providerId = provider.id;
    }
  },
  credentialId: ({ patch, credentialId }, out) => {
    if (patch.credentialId !== undefined) {
      out.credentialId = credentialId;
    }
  },
  baseUrl: ({ patch, baseUrl }, out) => {
    if (patch.baseUrl !== undefined) {
      out.baseUrl = baseUrl;
    }
  },
  model: ({ patch, model }, out) => {
    if (patch.model !== undefined) {
      out.model = model;
    }
  },
  api: ({ patch }, out) => {
    if (patch.api !== undefined) {
      out.api = patch.api;
    }
  },
  declared: ({ row, model, declared }, out) => {
    const { declared: next } = declaredPatch(row, model, declared);
    if (next !== undefined) {
      out.declared = next;
    }
  },
  transport: ({ patch }, out) => {
    if (patch.transport !== undefined) {
      out.transport = patch.transport;
    }
  },
  modelCheck: ({ row, model, patch }, out) => {
    const { modelCheck } = modelCheckPatch(row, model, patch.modelCheck);
    if (modelCheck !== undefined) {
      out.modelCheck = modelCheck;
    }
  },
  allowBackground: ({ patch }, out) => {
    if (patch.allowBackground !== undefined) {
      out.allowBackground = patch.allowBackground;
    }
  },
  promptCache: ({ patch }, out) => {
    if (patch.promptCache !== undefined) {
      out.promptCache = patch.promptCache;
    }
  },
} as const satisfies { readonly [K in keyof ConnectionFields]-?: (input: PatchInput, out: Partial<UserConnection>) => void };

/** The columns a patch may write, re-validated against the row's (possibly patched) provider. */
export async function validatedPatch(
  ctx: ConnectionContext,
  ownerId: UserId,
  row: UserConnection,
  patch: UpdateConnectionParams["patch"],
): Promise<Partial<UserConnection>> {
  const providerId = patch.providerId ?? row.providerId;
  const provider = requireProvider(ctx, ownerId, providerId);
  const api = patch.api ?? row.api;
  const declared = patch.declared === undefined ? undefined : withPickedRoutes(patch.declared);
  requireApi(withOwnRoutes(provider, declared === undefined ? row.declared : declared), api);
  if (declared !== undefined) {
    requireDeclaredRoutes(provider, declared, row.declared);
  }
  const baseUrl = patch.baseUrl ?? row.baseUrl;
  await requireBaseUrl(ctx, provider, baseUrl);
  const credentialId = patch.credentialId ?? row.credentialId;
  await requireCredential(ctx, ownerId, credentialId, provider);
  const model = patch.model === undefined ? row.model : requireModelId(patch.model);
  // Judged only when the patch moves the model or the provider: an unrelated edit never re-decides a stored id.
  if (patch.model !== undefined || patch.providerId !== undefined) {
    requireCatalogModel(ctx, ownerId, provider, model);
  }
  const input: PatchInput = { row, patch, provider, credentialId, baseUrl, model, declared };
  const columns: Partial<UserConnection> = {};
  for (const piece of Object.values(PATCH_COLUMNS)) {
    piece(input, columns);
  }
  return columns;
}
