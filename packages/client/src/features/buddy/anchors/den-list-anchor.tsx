import { Container } from "@orb/ui/layout";
import type { ReactElement, ReactNode } from "react";

export function DenListAnchor({ children }: { readonly children: ReactNode }): ReactElement {
  return (
    <Container height="fill" name="den-list">
      {children}
    </Container>
  );
}
