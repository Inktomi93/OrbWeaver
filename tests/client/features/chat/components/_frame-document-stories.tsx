import { AppErrorBoundary } from "@orb/client/lib";
import { CtClientProviders } from "@orb/testkit/browser";
import { useFrameDocument } from "@orb/ui/frame-markdown";
import type { ReactElement } from "react";
import { createElement } from "react";
import { BOUNDARY_CAUGHT, BUILDER_DEFECT, BUILT_LINE } from "./_frame-document-names.ts";

// The document builder under the app error boundary: a build that throws an error no frame-fault predicate recognises,
// or one that builds.
function Document({ defect }: { readonly defect: boolean }): ReactElement {
  const built = useFrameDocument(
    String(defect),
    () => {
      if (defect) {
        throw new RangeError(BUILDER_DEFECT);
      }
      return createElement("p", null, BUILT_LINE);
    },
    (markup) => markup,
  );
  return <output data-state={built.state}>{built.state === "ready" ? built.value : built.state}</output>;
}

/** The production frame document hook inside the app's error boundary. */
export function FrameDocumentBoundaryStory({ defect }: { readonly defect: boolean }): ReactElement {
  return (
    <CtClientProviders>
      <AppErrorBoundary renderFallback={(error): ReactElement => <p role="alert">{`${BOUNDARY_CAUGHT}: ${error.message}`}</p>}>
        <Document defect={defect} />
      </AppErrorBoundary>
    </CtClientProviders>
  );
}
