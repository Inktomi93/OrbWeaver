import type { PluginTriggerSubscriber } from "@orb/contracts/automation";

/** The in-process registry the membrane host registers plugin subscribers into. `ASSUMES(single-replica)`
 *  (the enabled-index / chat replay-ring annotation) — a per-process registration set. Created ONCE at compose,
 *  injected into `AutomationContext` (the fan-out reads it) and handed to the plugin-host wiring (`register`
 *  is the seam `events.on` closes over). */
export interface PluginSubscriberRegistry {
  /** Register a subscriber; returns an IDEMPOTENT unregister the membrane calls on disable/uninstall. */
  readonly register: (subscriber: PluginTriggerSubscriber) => () => void;
  /** Whether ANY registered subscriber declared `type` — the watcher's cheap pre-check (resolve no fact when
   *  neither a rule nor a plugin wants the event; preserves the "zero reads when unwatched" contract). */
  readonly hasSubscriberFor: (type: string) => boolean;
  /** Snapshot the current subscribers (the fan-out iterates this once per resolved event). */
  readonly list: () => readonly PluginTriggerSubscriber[];
}
