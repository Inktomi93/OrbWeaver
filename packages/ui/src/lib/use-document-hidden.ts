import { useSyncExternalStore } from "react";

// Page Visibility as an external store: the tab's hidden state is not React state, so it is subscribed, never
// mirrored into useState from an effect. `lib/` compiles without the DOM lib, so the document is read through a
// structural type.
interface VisibilityDocument {
  readonly hidden: boolean;
  readonly addEventListener: (type: "visibilitychange", listener: () => void) => void;
  readonly removeEventListener: (type: "visibilitychange", listener: () => void) => void;
}
const visibilityDocument = (globalThis as { document?: VisibilityDocument }).document;

function subscribeVisibility(onChange: () => void): () => void {
  visibilityDocument?.addEventListener("visibilitychange", onChange);
  return (): void => visibilityDocument?.removeEventListener("visibilitychange", onChange);
}
const getDocumentHidden = (): boolean => visibilityDocument?.hidden ?? false;
// A prerender has no tab, so nothing is hidden until a document says so.
const getDocumentHiddenServer = (): boolean => false;

/** Whether the page is hidden (a background tab, a minimized window), kept live through `useSyncExternalStore`. */
export function useDocumentHidden(): boolean {
  return useSyncExternalStore(subscribeVisibility, getDocumentHidden, getDocumentHiddenServer);
}
