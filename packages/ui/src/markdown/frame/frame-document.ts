// Render a tree to static markup for a FRAME DOCUMENT, off the render path. Its output keeps raw HTML unsanitized
// (`frame-markdown.tsx`), so it is a card-frame document's body and nothing else. `react-dom/server` loads on first
// use, so a transcript that frames nothing never pays for it.
//
// A FAULT IS CONTAINED, A DEFECT IS NOT (D375). A renderer that fails to load is a frame fault: the document answers
// `failed` with its class, it is reported once, and the caller draws the frame's error state. Any other error thrown by
// `build`, the static render or `finish` is a defect in our own render path: it is held and thrown during the next
// render, so it reaches the surface's error boundary instead of hiding behind the fault state.

import type { ReactElement } from "react";
import { createElement, useEffect, useEffectEvent, useState } from "react";
import type { FrameFault } from "../../content/sandbox-frame/frame-fault.ts";
import { FrameRendererUnavailableError, isFrameRendererUnavailable, reportFrameFault } from "../../content/sandbox-frame/frame-fault.ts";
import { FrameDocumentContext } from "./frame-document-context.ts";

/** Where one frame document stands: rendering, rendered and finished, or failed with the fault its frame shows. */
export type FrameDocument<T> =
  | { readonly state: "pending" }
  | { readonly state: "failed"; readonly fault: FrameFault }
  | { readonly state: "ready"; readonly value: T };

const PENDING = { state: "pending" } as const;

// What one render pass ended with: a document for its key, or a defect to throw to the error boundary.
type Rendered<T> = { readonly key: string; readonly document: FrameDocument<T> } | { readonly key: string; readonly defect: unknown };

async function loadRenderer(): Promise<typeof import("react-dom/server")> {
  try {
    return await import("react-dom/server");
  } catch (cause) {
    // A rejected dynamic import is the module failing to load, whatever its message says: that names the class.
    throw new FrameRendererUnavailableError("the frame document renderer failed to load", { cause });
  }
}

/**
 * Static markup of `build()` inside the frame-document context, handed to `finish` in the same pass (an effect, so
 * `finish` may read refs). `key` serializes everything `build` and `finish` read: it is the render's one trigger, so
 * a fresh closure per render never renders the markup again.
 *
 * @throws An error `build`, the static render or `finish` threw that is no frame fault, during the render after it.
 */
export function useFrameDocument<T>(key: string, build: () => ReactElement, finish: (markup: string) => T): FrameDocument<T> {
  const [rendered, setRendered] = useState<Rendered<T> | undefined>(undefined);
  const render = useEffectEvent(async (renderKey: string): Promise<Rendered<T>> => {
    try {
      const { renderToStaticMarkup } = await loadRenderer();
      return {
        key: renderKey,
        document: { state: "ready", value: finish(renderToStaticMarkup(createElement(FrameDocumentContext, { value: true }, build()))) },
      };
    } catch (error) {
      if (!isFrameRendererUnavailable(error)) {
        return { key: renderKey, defect: error };
      }
      reportFrameFault("reply", "renderer-unavailable", error);
      return { key: renderKey, document: { state: "failed", fault: "renderer-unavailable" } };
    }
  });
  useEffect(() => {
    let live = true;
    render(key)
      .then((next) => {
        if (live) {
          setRendered(next);
        }
      })
      .catch(reportError);
    return (): void => {
      live = false;
    };
  }, [key]);
  if (rendered?.key !== key) {
    return PENDING;
  }
  if ("defect" in rendered) {
    throw rendered.defect;
  }
  return rendered.document;
}
