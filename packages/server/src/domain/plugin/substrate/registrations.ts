/** THE ONE MINT of a plugin prompt transform's registry id: `plugin:<slug>:<name>:<seq>`, where `seq` is the host's
 *  process-wide registration counter. The id is the registry's key and a log line's name, never shown to a person: it
 *  carries the slug and a counter that moves with every activation. */
export function pluginTransformId(slug: string, name: string, seq: number): string {
  return `plugin:${slug}:${name}:${seq}`;
}

/** The per-emit `data` serialized-size ceiling — a private plugin event is a SIGNAL, not a document (the
 *  `ui.setState` 16 KiB posture). It bounds the fan-out cost: one emit is re-delivered to every subscriber, so a
 *  tight per-emit cap is what keeps a fan-out bounded. Over cap is a REFUSAL (a rejected guest promise). */
export const PLUGIN_PUBSUB_PAYLOAD_MAX_BYTES = 16_384;
