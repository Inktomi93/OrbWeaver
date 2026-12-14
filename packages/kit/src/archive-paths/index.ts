/** The single leading path segment every path shares (the browser's picked-folder wrapper), or null when they share
 *  none. The client plan and the server door both strip it, so the layout sniff and staging see the folder's contents. */
export function commonWrapper(paths: readonly string[]): string | null {
  const [first] = paths;
  if (first === undefined) {
    return null;
  }
  const slash = first.indexOf("/");
  if (slash === -1) {
    return null;
  }
  const wrapper = first.slice(0, slash);
  const prefix = `${wrapper}/`;
  return paths.every((p) => p.startsWith(prefix)) ? wrapper : null;
}
