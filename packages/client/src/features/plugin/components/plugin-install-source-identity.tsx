// The source identity shown at the plugin consent point. Remote installs repeat the reviewed URL and exact
// hash or commit so the person can identify the source the server will fetch again when they install.

import { Stack } from "@orb/ui/layout";
import { Text } from "@orb/ui/text";
import type { ReactElement } from "react";

const LOCAL_SOURCE_KINDS = ["file", "folder"] as const;
/** What a person picked from their own machine: one bundle file or a bundle folder. */
export type LocalSourceKind = (typeof LOCAL_SOURCE_KINDS)[number];

export function LocalSourceIdentity({ kind, name }: { readonly kind: LocalSourceKind; readonly name: string }): ReactElement {
  return (
    <Text cap="prose" prose={true} voice="gloss">
      Source {kind === "file" ? "file" : "folder"}: {name}
    </Text>
  );
}

export function RemoteSourceIdentity({ kind, url, identity }: { readonly kind: "git" | "url"; readonly url: string; readonly identity: string }): ReactElement {
  const identityLabel = kind === "git" ? "Reviewed commit" : "Reviewed SHA-256";
  return (
    <Stack gap="tight">
      <Text cap="prose" prose={true} voice="gloss">
        {kind === "git" ? "Source repository" : "Source URL"}
      </Text>
      <Text className="min-inline-0" whitespace="preWrap" wrap="anywhere" selectAll={true} voice="datumMono">
        {url}
      </Text>
      <Text cap="prose" prose={true} voice="gloss">
        {identityLabel}
      </Text>
      <Text className="min-inline-0" whitespace="preWrap" wrap="anywhere" selectAll={true} voice="datumMono">
        {identity}
      </Text>
    </Stack>
  );
}
