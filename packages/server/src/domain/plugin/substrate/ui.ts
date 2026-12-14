/** Max serialized bytes of ONE `plugin.uiHostCall` result payload (the server→client direction). */
export const PLUGIN_UI_HOST_CALL_RESULT_MAX_BYTES = 1_048_576;

/** The arg-string a `/plugin <slug> <name> <rest>` dispatch hands the guest, capped at the membrane. A command
 *  is a control affordance, not a paste target — a plugin that needs a document takes it through its own surface. */
export const PLUGIN_COMMAND_ARGS_MAX = 2000;

/** A toast body cap. Transient viewer-local feedback reads at a glance or it reads as noise; the durable,
 *  longer channel is `notifications.post` (200 chars, its own recipient rules). */
export const PLUGIN_TOAST_MAX_CHARS = 200;

/** The bounded per-plugin UI outbox depth. Small on purpose: the outbox exists to carry an invocation's
 *  host-mediated effects to the person who triggered it, never to accumulate a backlog — a plugin whose toasts
 *  nobody is present for is a plugin talking to an empty room. Oldest is evicted. */
export const PLUGIN_UI_OUTBOX_MAX = 8;
