import type { ReactElement } from "react";

export function Name({ name }: { readonly name: string }): ReactElement {
  return <div title={name}>{name}</div>;
}
