// The address a shipped list's Open may open. A restored backup can carry any string in `source.url`, so the address is
// parsed once and the parsed `href` is the only thing opened. Only an http or https address with no user name or password
// qualifies: a user name reads as a host (`https://bank.example@elsewhere.test`), and the same rule vets a framed link.

/** The serialized address to open, or `null` when `address` is not an openable web address. */
export function openableSourceHref(address: string): string | null {
  const parsed = URL.parse(address);
  if (parsed === null || (parsed.protocol !== "http:" && parsed.protocol !== "https:") || parsed.username !== "" || parsed.password !== "") {
    return null;
  }
  return parsed.href;
}
