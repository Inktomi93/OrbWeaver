// The words a user reads when a server answers a request with a redirect, which is never followed. Zero imports, so a
// test reads the same copy production shows.

/** What the failure says: where the server pointed and what to type instead. `address` is the redirect's origin, or `null`
 *  when the server named no usable target. */
export function redirectRefusalCopy(label: string, status: number, address: string | null): string {
  return address === null
    ? `${label}: the server answered ${status} and sent us elsewhere without saying where. Use the address its provider documents as the Server URL.`
    : `${label}: the server answered ${status} and sent us to ${address}. Use that address as the Server URL.`;
}
