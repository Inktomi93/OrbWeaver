// domain/databank — COMPOSITION ROOT: wires the verbs over the DI bundle (zero logic). The databank store:
// uploaded/authored source documents (a NEW single-owned canon producer, D49) + their derived
// `document_chunks` (a chat_segments twin, written ONLY through the injected `embeddingsStore`), attached at
// the global/chat scopes for retrieval. `DatabankContext` is assembled at the entry root (db + injected
// clock/id + the injected cross-feature ops) and passed in. The chunk→embed ingest subsystem is a SEPARATE
// product (`createDatabankIngest`) the workload runners reach through `env.databank.*` — not on this
// tRPC-facing surface (build-never-blocks: the verb enqueues, the runner ingests).

import type { DbAssemblyInput } from "@orb/db/wiring";
import { databaseForOwner } from "@orb/db/wiring-owner";
import type { DatabankContext, DatabankService } from "./contract/service.ts";
import { createAttachGlobal } from "./verbs/attach/attach-global.ts";
import { createAttachToCharacter } from "./verbs/attach/attach-to-character.ts";
import { createAttachToChat } from "./verbs/attach/attach-to-chat.ts";
import { createDetachFromCharacter } from "./verbs/attach/detach-from-character.ts";
import { createDetachFromChat } from "./verbs/attach/detach-from-chat.ts";
import { createDetachGlobal } from "./verbs/attach/detach-global.ts";
import { createListGlobal } from "./verbs/attach/list-global.ts";
import { createBankHealth } from "./verbs/bank-health.ts";
import { createCreateFromText } from "./verbs/create-from-text.ts";
import { createGatherRetrieval } from "./verbs/gather-retrieval.ts";
import { createGet } from "./verbs/get.ts";
import { createImportAttached } from "./verbs/import-attached.ts";
import { createList } from "./verbs/list.ts";
import { createListActiveForChat } from "./verbs/list-active-for-chat.ts";
import { createListAttachments } from "./verbs/list-attachments.ts";
import { createReindex } from "./verbs/reindex.ts";
import { createRemove } from "./verbs/remove.ts";
import { createRename } from "./verbs/rename.ts";
import { createFinalizeScrape } from "./verbs/scrape/finalize-scrape.ts";
import { createScrapeWeb } from "./verbs/scrape/scrape-web.ts";
import { createScrapeWiki } from "./verbs/scrape/scrape-wiki.ts";
import { createScrapeYoutube } from "./verbs/scrape/scrape-youtube.ts";
import { createUpload } from "./verbs/upload.ts";

export function createDatabankService(input: DbAssemblyInput<DatabankContext>): DatabankService {
  const ctx: DatabankContext = { ...input, db: databaseForOwner(input.db) };
  const upload = createUpload(ctx);
  const attachGlobal = createAttachGlobal(ctx);
  const attachToChat = createAttachToChat(ctx);
  const attachToCharacter = createAttachToCharacter(ctx);
  const finalizeScrape = createFinalizeScrape(ctx);
  return {
    upload,
    importAttached: createImportAttached({ upload, attachGlobal, attachToCharacter, attachToChat }),
    createFromText: createCreateFromText(ctx),
    scrapeWeb: createScrapeWeb(ctx, { finalizeScrape }),
    scrapeYoutube: createScrapeYoutube(ctx, { finalizeScrape }),
    scrapeWiki: createScrapeWiki(ctx, { finalizeScrape }),
    get: createGet(ctx),
    list: createList(ctx),
    bankHealth: createBankHealth(ctx),
    rename: createRename(ctx),
    remove: createRemove(ctx),
    reindex: createReindex(ctx),
    attachGlobal,
    detachGlobal: createDetachGlobal(ctx),
    listGlobal: createListGlobal(ctx),
    attachToChat,
    detachFromChat: createDetachFromChat(ctx),
    attachToCharacter,
    detachFromCharacter: createDetachFromCharacter(ctx),
    listAttachments: createListAttachments(ctx),
    listActiveForChat: createListActiveForChat(ctx),
    gatherRetrieval: createGatherRetrieval(ctx),
  };
}
