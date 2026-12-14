/** The most bytes one `assets.read` call returns. A bounded read of the installer's own
 *  CAS: the membrane already caps a serialized RESULT (`HOST_FN_RESULT_CAP_BYTES`), and base64 inflates ~4/3, so
 *  the byte ceiling here is the honest pre-encode bound — an asset over it is a typed refusal of the CALL, not a
 *  truncated read (a guest must not mistake a clipped image for the whole one). 1 MiB mirrors `net.fetch`'s
 *  response cap: the two "read external/own bytes into the guest" surfaces carry the same bound. */
export const PLUGIN_ASSET_READ_MAX_BYTES = 1_048_576;
