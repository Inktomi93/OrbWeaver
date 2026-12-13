import type { ReactElement } from "react";

export function TitledClip({ sentence }: { readonly sentence: string }): ReactElement {
  return <div title={sentence}>{sentence}</div>;
}
