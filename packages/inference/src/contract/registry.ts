import type { ProviderDef, ProviderId } from "@orb/contracts/inference";
import type { LookupText, PluginId, UserId } from "@orb/kit/ids";
import type { InferenceDeps, PluginRowSource } from "./runtime.ts";
import type { ScrubbedText } from "./scrubbed.ts";

export interface BackendDef {
  /** The missing need's name, or `null` when the wire can be built on these deps. */
  readonly needs: (deps: InferenceDeps) => ScrubbedText | null;
}

export interface ProviderRegistry {
  /** The row `viewer` may use: a built-in or admin row, or `viewer`'s own plugin row their enabled install serves. */
  readonly get: (id: LookupText<ProviderId>, viewer: UserId) => ProviderDef | undefined;
  /** Every row `viewer` may use, under the same rule as {@link ProviderRegistry.get}. */
  readonly list: (viewer: UserId) => readonly ProviderDef[];
  /** A deployment-wide row (built-in or admin) for a principal-free operator path. Never a plugin row. */
  readonly deploymentRow: (id: LookupText<ProviderId>) => ProviderDef | undefined;
  /** Add the deployment's admin row; `null` when the id already has one. Refuses a built-in id, a `plugin:` id and
   *  a malformed row. */
  readonly createAdmin: (row: unknown, admin: UserId) => Promise<ProviderDef | null>;
  /** Replace an admin row and keep who added it; `null` when no admin row of that id has this row's endpoint. */
  readonly updateAdmin: (row: unknown) => Promise<ProviderDef | null>;
  readonly drop: (id: ProviderId) => Promise<void>;
  /** Validate the complete manifest set, then atomically link it to this plugin install owner's claims. */
  readonly registerPlugin: (rows: readonly unknown[], origin: PluginRowSource) => Promise<readonly ProviderDef[]>;
  /** Unlink this plugin install's claims; each owner's claimed definition remains as their tombstone. */
  readonly dropPlugin: (pluginId: PluginId) => Promise<void>;
}
