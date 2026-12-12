// The provider REGISTRY: the built-in rows ∪ the ProviderStore's runtime rows (plugin/admin), one schema.
// A built-in id can never be shadowed — an admin row with a colliding id is a typed refusal — so a runtime row
// can never inherit another id's sealed credentials by AAD. Rows persist in `provider_rows`;
// a connection on a not-yet-activated plugin provider reads `no-connection` until activation, never a parse
// error.
// SCOPE (D147, D265): every read names its viewer. A `plugin:` id answers a viewer only with THAT viewer's own
// claimed definition, served by their enabled install; any other viewer gets the same `undefined` an
// unregistered id gets. Two viewers may hold different definitions of one id, and neither sees the other's.

import type { ProviderDef } from "@orb/contracts/inference";
import { BUILTIN_PROVIDERS, isPluginProviderId, PLUGIN_PROVIDER_ID_PREFIX, pluginNameOfProviderId, providerDefSchema } from "@orb/contracts/inference";
import { errorMessage, toError } from "@orb/kit/error-message";
import type { UserId } from "@orb/kit/ids";
import { z } from "zod";
import { NO_PROVIDER_SECRETS, quotedText } from "#backends/http";
import { ownText } from "#contract";
import { ProviderError } from "../contract/errors.ts";
import type { ProviderRegistry } from "../contract/registry.ts";
import type { PluginRowSource, ProviderSnapshot, ProviderStore } from "../contract/runtime.ts";

function servedByOwner(snapshot: ProviderSnapshot): Map<UserId, ReadonlyMap<string, ProviderDef>> {
  const byOwner = new Map<UserId, Map<string, ProviderDef>>();
  for (const { ownerId, row } of snapshot.installs) {
    const rows = byOwner.get(ownerId) ?? new Map<string, ProviderDef>();
    rows.set(row.id, row);
    byOwner.set(ownerId, rows);
  }
  return byOwner;
}

function replaceEntries<K, V>(target: Map<K, V>, next: ReadonlyMap<K, V>): void {
  target.clear();
  for (const [key, value] of next) {
    target.set(key, value);
  }
}

export async function createProviderRegistry(store: ProviderStore): Promise<ProviderRegistry> {
  const builtins = new Map<string, ProviderDef>(BUILTIN_PROVIDERS.map((row) => [row.id, row]));
  // Admin rows: deployment-wide. Plugin rows live only in `served`, per owner.
  const runtime = new Map<string, ProviderDef>();
  const served = new Map<UserId, ReadonlyMap<string, ProviderDef>>();
  let publicationTail: Promise<void> = Promise.resolve();

  const deploymentRowOf = (id: string): ProviderDef | undefined => builtins.get(id) ?? runtime.get(id);

  const publishInOrder = <T>(publish: () => Promise<T> | T): Promise<T> => {
    const publication = publicationTail.then(publish);
    publicationTail = publication.then(
      () => undefined,
      () => undefined,
    );
    return publication;
  };

  const refresh = (): Promise<void> => {
    // Start the read at invocation time, but publish snapshots in invocation order. Each snapshot carries
    // every owner's served rows, and per-plugin lifecycle lanes do not order one install's removal against an
    // older read taken for another install.
    let read: Promise<ProviderSnapshot>;
    try {
      read = store.list();
    } catch (error) {
      read = Promise.reject(toError(error));
    }
    // A failed read (sync throw or rejection) is held as `ok: false` and thrown inside `publishInOrder`, so the `refresh` caller sees it and it is never read as an empty provider list.
    const snapshot = read.then(
      (value) => ({ ok: true as const, value }),
      (error: unknown) => ({ ok: false as const, error }),
    );
    return publishInOrder(async () => {
      const listed = await snapshot;
      if (!listed.ok) {
        throw listed.error;
      }
      replaceEntries(runtime, new Map(listed.value.rows.filter((row) => !builtins.has(row.id)).map((row) => [row.id, row])));
      replaceEntries(served, servedByOwner(listed.value));
    });
  };
  await refresh();

  const parseRow = (raw: unknown): ProviderDef => {
    const parsed = providerDefSchema.safeParse(raw);
    if (!parsed.success) {
      throw new ProviderError({
        kind: "invalid",
        retryable: false,
        message: ownText`provider row rejected:\n${quotedText(z.prettifyError(parsed.error), NO_PROVIDER_SECRETS)}`,
      });
    }
    return parsed.data;
  };
  const parseAdminRow = (raw: unknown): ProviderDef => {
    const row = parseRow(raw);
    if (builtins.has(row.id)) {
      throw new ProviderError({ kind: "invalid", retryable: false, message: ownText`provider "${row.id}" is built-in and cannot be shadowed` });
    }
    if (isPluginProviderId(row.id)) {
      throw new ProviderError({
        kind: "invalid",
        retryable: false,
        message: ownText`an admin-added provider id is bare; the ${PLUGIN_PROVIDER_ID_PREFIX} namespace is reserved for plugin manifests`,
      });
    }
    return row;
  };
  const validatePluginRows = (rows: readonly unknown[], origin: PluginRowSource): readonly ProviderDef[] => {
    const parsed = rows.map(parseRow);
    const seen = new Set<string>();
    for (const row of parsed) {
      if (!isPluginProviderId(row.id) || pluginNameOfProviderId(row.id) !== origin.pluginName) {
        throw new ProviderError({
          kind: "invalid",
          retryable: false,
          message: ownText`a plugin provider id must be ${PLUGIN_PROVIDER_ID_PREFIX}${quotedText(origin.pluginName, NO_PROVIDER_SECRETS)}/<id>`,
        });
      }
      if (seen.has(row.id)) {
        throw new ProviderError({ kind: "invalid", retryable: false, message: ownText`plugin provider "${row.id}" is declared more than once` });
      }
      seen.add(row.id);
    }
    return parsed;
  };
  const registerPlugin = async (rows: readonly unknown[], origin: PluginRowSource): Promise<readonly ProviderDef[]> => {
    const parsed = validatePluginRows(rows, origin);
    const replaced = await store.replacePlugin(parsed, origin.plugin);
    if (!replaced.ok) {
      throw new ProviderError({
        kind: "invalid",
        retryable: false,
        message: ownText`provider "${replaced.conflictingId}" is already bound to a different definition for this installer; a changed definition needs a new provider id`,
      });
    }
    try {
      await refresh();
    } catch (publishError) {
      // The DB write is authoritative only once the live registry has accepted the same snapshot. A failed
      // publish is therefore compensated before activation reports failure; otherwise restart could discover
      // a claim link from an activation whose guest never became resident.
      try {
        await store.removePlugin(origin.plugin);
        // A later refresh may already have captured this claim link while our failed publication was
        // queued. Publish the post-rollback store snapshot after those captures so none can resurrect it.
        await refresh();
      } catch (rollbackError) {
        // The fields a SuppressedError carries are non-enumerable, so a log line or a stored `lastError` that reads the
        // message and the own properties sees neither failure unless the message names both.
        // biome-ignore lint/style/useErrorCause: SuppressedError carries both errors in its `error` and `suppressed` fields, which the rule does not read.
        throw new SuppressedError(
          rollbackError,
          publishError,
          `provider activation failed (${errorMessage(publishError)}) and plugin ${origin.plugin}'s claim rollback failed (${errorMessage(rollbackError)})`,
        );
      }
      throw publishError;
    }
    return parsed;
  };

  return {
    get: (id, viewer): ProviderDef | undefined => deploymentRowOf(id) ?? served.get(viewer)?.get(id),
    list: (viewer) => [...builtins.values(), ...runtime.values(), ...(served.get(viewer)?.values() ?? [])],
    deploymentRow: deploymentRowOf,
    createAdmin: async (raw, admin): Promise<ProviderDef | null> => {
      const row = parseAdminRow(raw);
      if (!(await store.createAdmin(row, admin))) {
        return null;
      }
      await publishInOrder(() => runtime.set(row.id, row));
      return row;
    },
    updateAdmin: async (raw): Promise<ProviderDef | null> => {
      const row = parseAdminRow(raw);
      if (!(await store.updateAdmin(row))) {
        return null;
      }
      await publishInOrder(() => runtime.set(row.id, row));
      return row;
    },
    drop: async (id): Promise<void> => {
      if (builtins.has(id)) {
        throw new ProviderError({ kind: "invalid", retryable: false, message: ownText`provider "${id}" is built-in and cannot be dropped` });
      }
      if (!(await store.removeAdmin(id))) {
        throw new ProviderError({ kind: "invalid", retryable: false, message: ownText`provider "${id}" is not an admin-owned row` });
      }
      await publishInOrder(() => runtime.delete(id));
    },
    registerPlugin,
    dropPlugin: async (pluginId): Promise<void> => {
      await store.removePlugin(pluginId);
      await refresh();
    },
  };
}
