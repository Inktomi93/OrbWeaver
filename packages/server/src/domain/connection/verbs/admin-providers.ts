// verbs: listAdminProviders · createAdminProvider · updateAdminProvider · removeAdminProvider — the admin provider
// rows (Tier-3b-Providers §1: a provider is a row through the one schema, built-in · plugin manifest · admin).
// An admin row is deployment-wide and carries no secret: every user's picker offers it, and each user pairs it
// with their own credential through the connection admission (D17). Every verb gates on the injected
// `requireAdmin`; the router's `adminProcedure` is the first gate, this is the second.
// - The admin who creates a row is its origin, and an edit keeps it.
// - An edit changes only `AdminProviderPatch` fields. The endpoint is fixed once created, because users' sealed
//   credentials ride the id to its base URL (`packages/contracts/src/inference/admin-provider.ts`).
// - A label cannot contain the dot of `CONNECTION_LABEL_SEPARATOR` or a lookalike of it: the picker appends ` · <host>` to
//   it, and a label with its own separator could place a fake host before the real one.
// - A fixed base URL passes the same egress admission a connection's does.
// - Removing a row leaves the connections on it: they resolve `no-connection`, and the user's list shows them
//   as "Provider unavailable", the same state a disabled plugin's provider leaves.
// - Create, edit and removal each announce `connectionsChanged` to every enabled user, so a picker follows the row
//   without a reload. The user list comes from the injected `listEnabledUserIds`: this domain never reads the users table.
// - A connection and a saved key carry only the provider id, and the id is half of the key's AAD, so a retained row
//   follows the id to whatever definition the registry holds for it next. Create therefore refuses an id that any
//   user's connection or key still names, whichever admin removed the old row (Tier-3b-Providers §11.12, D17).

import type { AdminProviderPatch, AdminProviderView, ProviderDef, ProviderDefInput, ProviderId, ProviderRoute } from "@orb/contracts/inference";
import { builtinProvider, CONNECTION_LABEL_SEPARATOR, CONNECTION_OP_CODES, isPluginProviderId, providerDefSchema } from "@orb/contracts/inference";
import { DomainOperationError } from "@orb/kit/errors";
import { showsLookalikeOf } from "@orb/kit/handle-key";
import type { UserId } from "@orb/kit/ids";
import { z } from "zod";
import type { ConnectionContext, ConnectionService } from "../contract/service.ts";
import { anyConnectionNamesProvider, fetchAdminProviderRow, listAdminProviderRows } from "../persistence/provider-rows.ts";
import { routeAnswers, sameRouteMatch } from "../substrate/admin-provider.ts";
import { requireAdmittedUrl } from "../substrate/admission.ts";

type AdminProviderVerbs = Pick<ConnectionService, "listAdminProviders" | "createAdminProvider" | "updateAdminProvider" | "removeAdminProvider">;

// A built-in id and a `plugin:` id are never an admin row's: the registry and the namespace CHECK keep them apart.
const isReservedId = (id: ProviderId): boolean => builtinProvider(id) !== undefined || isPluginProviderId(id);
const ENTITY_TYPE = "provider";

function notAdminRow(id: ProviderId): DomainOperationError {
  return new DomainOperationError(CONNECTION_OP_CODES.providerNotAdminRow, `"${id}" is not a provider an admin added.`);
}

// The row as the registry serves it now, refused unless it is an admin row.
function requireAdminRow(ctx: ConnectionContext, id: ProviderId): ProviderDef {
  const row = isReservedId(id) ? undefined : ctx.runtime.providers.registry.deploymentRow(id);
  if (row === undefined) {
    throw notAdminRow(id);
  }
  return row;
}

async function requireView(ctx: ConnectionContext, id: ProviderId): Promise<AdminProviderView> {
  const view = await fetchAdminProviderRow(ctx.db, id);
  if (view === null) {
    throw notAdminRow(id);
  }
  return view;
}

type RoutePatch = NonNullable<AdminProviderPatch["routes"]>[number];

// One route with its edit applied; its wire, dialect and path stay as stored (D17).
function patchedRoute(route: ProviderRoute, edit: RoutePatch): ProviderRoute {
  const serves = patchedOptional(edit.serves, route.serves);
  const features = patchedOptional(edit.features, route.features);
  const { serves: _serves, features: _features, ...endpoint } = route;
  return {
    ...endpoint,
    ...(edit.apis === undefined ? {} : { apis: edit.apis }),
    ...(serves === undefined ? {} : { serves }),
    ...(features === undefined ? {} : { features }),
  };
}

// A `null` in the patch clears that optional field; an absent key keeps the row's value. Each route edit lands on the
// stored route it matches by identity, never by position, and an edit whose route the row no longer holds is refused;
// a route no edit names is kept untouched. The result is parsed by the caller, because a changed `apis`/`serves` must
// still fit the route's wire.
function patched(row: ProviderDef, patch: AdminProviderPatch): ProviderDefInput {
  const edits = patch.routes ?? [];
  // Two edits of one route would leave one of them unapplied with no word, so the patch names each route once.
  const repeated = edits.find((edit, at) => edits.slice(0, at).some((earlier) => sameRouteMatch(earlier.match, edit.match)));
  if (repeated !== undefined) {
    throw new DomainOperationError(
      CONNECTION_OP_CODES.providerRowInvalid,
      `The edit names the ${repeated.match.wire} route at ${repeated.match.path ?? "its base URL"} more than once.`,
    );
  }
  const missing = edits.find((edit) => !row.routes.some((route) => routeAnswers(route, edit.match)));
  if (missing !== undefined) {
    throw new DomainOperationError(
      CONNECTION_OP_CODES.providerRouteMissing,
      `"${row.id}" has no ${missing.match.wire} route at ${missing.match.path ?? "its base URL"} serving ${missing.match.apis.join(", ") || "no api"}: it changed after it was read.`,
    );
  }
  const routes = row.routes.map((route) => {
    const edit = edits.find((candidate) => routeAnswers(route, candidate.match));
    return edit === undefined ? route : patchedRoute(route, edit);
  });
  const { docsUrl: rowDocsUrl, features: rowFeatures, routes: _routes, ...fixed } = row;
  const docsUrl = patchedOptional(patch.docsUrl, rowDocsUrl);
  const features = patchedOptional(patch.features, rowFeatures);
  return {
    ...fixed,
    label: patch.label ?? row.label,
    catalog: patch.catalog ?? row.catalog,
    metered: patch.metered ?? row.metered,
    ...(features === undefined ? {} : { features }),
    ...(docsUrl === undefined ? {} : { docsUrl }),
    routes,
  };
}

/** A patch field's rule: absent keeps the row's value, `null` clears it, a value replaces it. */
function patchedOptional<T>(next: T | null | undefined, current: T | undefined): T | undefined {
  return next === undefined ? current : (next ?? undefined);
}

// The picker names an admin row `<label> · <host>`, so a label carrying the separator could end in a host of its own
// and read as the row's server before the real suffix. The check runs on the label a write would store, and on the bare
// dot, so dropping the spaces around it does not slip a lookalike past. A lookalike of the dot (a confusable, its
// compatibility form, a letter that decomposes to it) reads the same in the picker, so it is the separator too.
const LABEL_SEPARATOR_MARK = CONNECTION_LABEL_SEPARATOR.trim();
function requireSeparatorFreeLabel(label: string): void {
  if (showsLookalikeOf(label, LABEL_SEPARATOR_MARK)) {
    throw new DomainOperationError(
      CONNECTION_OP_CODES.providerLabelSeparator,
      `A provider label cannot contain "${LABEL_SEPARATOR_MARK}" or a character that looks like it.`,
    );
  }
}

function idTaken(id: ProviderId): DomainOperationError {
  return new DomainOperationError(CONNECTION_OP_CODES.providerIdTaken, `A provider with the id "${id}" already exists.`);
}

// The live row answers first, so an id the list shows reads as taken, not as in use by its own connections.
async function requireUnclaimedId(ctx: ConnectionContext, id: ProviderId): Promise<void> {
  if (ctx.runtime.providers.registry.deploymentRow(id) !== undefined) {
    throw idTaken(id);
  }
  if ((await anyConnectionNamesProvider(ctx.db, id)) || (await ctx.providerKeysHeld(id))) {
    throw new DomainOperationError(
      CONNECTION_OP_CODES.providerIdInUse,
      `Users still hold connections or keys under "${id}", and they would follow the id to this definition.`,
    );
  }
}

async function audit(ctx: ConnectionContext, admin: UserId, action: string, id: ProviderId): Promise<void> {
  await ctx.audit({ actorUserId: admin, action, entityType: ENTITY_TYPE, entityId: id }, ctx.now());
}

// Every enabled user's picker offers an admin row, so each write tells every one of them. The audience is read before
// the write, so this emit after it is total: nothing past the durable write can reject.
function announce(ctx: ConnectionContext, everyone: readonly UserId[]): void {
  for (const userId of everyone) {
    ctx.emitUserEvent(userId, { type: "connectionsChanged" });
  }
}

function createList(ctx: ConnectionContext): ConnectionService["listAdminProviders"] {
  return async ({ principal }): Promise<readonly AdminProviderView[]> => {
    ctx.requireAdmin(principal);
    return await listAdminProviderRows(ctx.db);
  };
}

function createCreate(ctx: ConnectionContext): ConnectionService["createAdminProvider"] {
  return async ({ principal, provider }): Promise<AdminProviderView> => {
    const admin = ctx.requireAdmin(principal);
    if (isReservedId(provider.id)) {
      throw new DomainOperationError(
        CONNECTION_OP_CODES.providerIdReserved,
        `"${provider.id}" is reserved: it is a built-in provider's id or sits in the plugin: namespace.`,
      );
    }
    requireSeparatorFreeLabel(provider.label);
    await requireUnclaimedId(ctx, provider.id);
    if (provider.baseUrl !== undefined) {
      await requireAdmittedUrl(ctx, provider.baseUrl);
    }
    const everyone = await ctx.listEnabledUserIds(principal);
    // A second create racing this one still lands once: the store's insert refuses the later id.
    if ((await ctx.runtime.providers.createAdmin(provider, admin)) === null) {
      throw idTaken(provider.id);
    }
    await audit(ctx, admin, "provider.create", provider.id);
    announce(ctx, everyone);
    return await requireView(ctx, provider.id);
  };
}

function createUpdate(ctx: ConnectionContext): ConnectionService["updateAdminProvider"] {
  return async ({ principal, providerId, patch }): Promise<AdminProviderView> => {
    const admin = ctx.requireAdmin(principal);
    // The patch's features are already the features parse's output, so their declared paths are minted (the
    // `DeclaredPath` brand); only the whole row below can still fail.
    const next = patched(requireAdminRow(ctx, providerId), patch);
    requireSeparatorFreeLabel(next.label);
    const parsed = providerDefSchema.safeParse(next);
    if (!parsed.success) {
      throw new DomainOperationError(CONNECTION_OP_CODES.providerRowInvalid, z.prettifyError(parsed.error));
    }
    const everyone = await ctx.listEnabledUserIds(principal);
    // `null` here means the row went, or came back with another endpoint, after the read above.
    if ((await ctx.runtime.providers.updateAdmin(parsed.data)) === null) {
      throw notAdminRow(providerId);
    }
    await audit(ctx, admin, "provider.update", providerId);
    announce(ctx, everyone);
    return await requireView(ctx, providerId);
  };
}

function createRemove(ctx: ConnectionContext): ConnectionService["removeAdminProvider"] {
  return async ({ principal, providerId }): Promise<void> => {
    const admin = ctx.requireAdmin(principal);
    requireAdminRow(ctx, providerId);
    const everyone = await ctx.listEnabledUserIds(principal);
    await ctx.runtime.providers.drop(providerId);
    await audit(ctx, admin, "provider.remove", providerId);
    announce(ctx, everyone);
  };
}

/** The admin provider-row verb bundle (one factory named for the file). */
export function createAdminProviders(ctx: ConnectionContext): AdminProviderVerbs {
  return {
    listAdminProviders: createList(ctx),
    createAdminProvider: createCreate(ctx),
    updateAdminProvider: createUpdate(ctx),
    removeAdminProvider: createRemove(ctx),
  };
}
