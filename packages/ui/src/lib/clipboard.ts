// The one clipboard write. The async Clipboard API exists only in a secure context, and this app
// can be served over plain http on a LAN, so "no clipboard" is a normal outcome, reported apart from a refusal.
// `lib/` compiles without the DOM lib, so the globals are read through structural types.

/** What a write came to: on the clipboard, impossible on an insecure page, or refused by the browser. */
const CLIPBOARD_OUTCOMES = ["copied", "insecure", "refused"] as const;
export type ClipboardOutcome = (typeof CLIPBOARD_OUTCOMES)[number];

interface ClipboardGlobals {
  readonly isSecureContext?: boolean;
  readonly navigator?: { readonly clipboard?: { readonly writeText: (text: string) => Promise<void> } };
}

/** The name the Clipboard API gives a refused write: no permission, or a page without focus. */
const WRITE_REFUSAL_NAME = "NotAllowedError";

/**
 * Write `text` to the system clipboard. The promise resolves to the outcome: the browser's refusal is the `refused`
 * outcome, which every caller surfaces, and any other failure rejects. It settles after the caller returns, so a
 * click that clears its status first has that clear committed before the outcome lands.
 */
export function writeClipboardText(text: string): Promise<ClipboardOutcome> {
  const globals = globalThis as ClipboardGlobals;
  const clipboard = globals.navigator?.clipboard;
  if (clipboard === undefined) {
    return Promise.resolve(globals.isSecureContext === false ? "insecure" : "refused");
  }
  return clipboard.writeText(text).then(
    (): ClipboardOutcome => "copied",
    (error: unknown): ClipboardOutcome => {
      if (!(error instanceof DOMException && error.name === WRITE_REFUSAL_NAME)) {
        throw error;
      }
      return "refused";
    },
  );
}
