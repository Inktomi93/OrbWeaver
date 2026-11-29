// The library export's preflight: open reads the dry run for the picked kinds (or learns another export runs), the download
// fetches the zip the preview described, and closing drops a read still in flight.

import type { PortableExportReport, PortableKind } from "@orb/contracts/portability";
import { useEffect, useRef, useState } from "react";
import { fetchLibraryExportPreview, isHttpFailure } from "#data";
import { downloadUrl } from "#lib";
import { buildLibraryExportDryRunHref, buildLibraryExportHref } from "../lib/portability-model.ts";

type LibraryExportPreviewState =
  | { readonly status: "off" }
  | { readonly status: "reading" }
  | { readonly status: "failed" }
  | { readonly status: "running" }
  | { readonly status: "ready"; readonly report: PortableExportReport; readonly href: string };

export interface LibraryExportPreview {
  readonly state: LibraryExportPreviewState;
  readonly open: (selected: ReadonlySet<PortableKind>) => void;
  readonly close: () => void;
  readonly download: () => void;
}

export function useLibraryExportPreview(): LibraryExportPreview {
  const [state, setState] = useState<LibraryExportPreviewState>({ status: "off" });
  const reading = useRef<AbortController | null>(null);
  useEffect(
    () => (): void => {
      reading.current?.abort();
    },
    [],
  );

  const close = (): void => {
    reading.current?.abort();
    reading.current = null;
    setState({ status: "off" });
  };

  const open = (selected: ReadonlySet<PortableKind>): void => {
    reading.current?.abort();
    const controller = new AbortController();
    reading.current = controller;
    // The download takes the kinds the preview read, so a pick changed while it reads cannot download a zip it did not describe.
    const href = buildLibraryExportHref(selected);
    setState({ status: "reading" });
    fetchLibraryExportPreview(buildLibraryExportDryRunHref(selected), controller.signal)
      .then(
        (answer) => {
          if (!controller.signal.aborted) {
            setState(answer === null ? { status: "running" } : { status: "ready", report: answer, href });
          }
        },
        (error: unknown) => {
          if (controller.signal.aborted) {
            return;
          }
          if (!isHttpFailure(error)) {
            throw error;
          }
          setState({ status: "failed" });
        },
      )
      .catch(globalThis.reportError);
  };

  const download = (): void => {
    if (state.status === "ready") {
      downloadUrl(state.href);
    }
    close();
  };

  return { state, open, close, download };
}
