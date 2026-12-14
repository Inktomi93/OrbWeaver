/** A private-event channel NAME — the surface-id ident grammar (a bounded programmatic key, never arbitrary
 *  text): a channel coordinate keys the resident bus map, so an unbounded one is an unbounded-key DoS. */
export const PLUGIN_PUBSUB_NAME_RE = /^[a-z][a-z0-9_]{0,40}$/;
/** How many `host.pubsub.on` subscriptions ONE resident plugin may register. Each pins a guest handler handle for
 *  the instance lifetime + a resident bus map entry; bounding the count keeps the bus map bounded (the count is
 *  small because a plugin listens to a handful of sibling channels, not hundreds). Extra subscriptions past the
 *  cap are a REGISTRATION refusal (logged, the subscription absent), never activation-fatal. */
export const PLUGIN_PUBSUB_SUBSCRIPTIONS_MAX = 32;
