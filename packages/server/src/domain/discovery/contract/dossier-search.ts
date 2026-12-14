import type { SimilarCharactersOp } from "#src/ports/search.ts";

export interface DossierSearchDeps {
  readonly similarCharacters: SimilarCharactersOp<AbortSignal>;
}
