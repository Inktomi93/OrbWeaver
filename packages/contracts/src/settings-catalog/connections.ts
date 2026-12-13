import type { CatalogGroup } from "./types.ts";

// The ids the connection doors address: `ADD_CONNECTION_DOOR` and the role doors in `packages/client/src/lib/connection-roles.ts`
// open them from outside the Connections group, so a door and the leaf it opens cannot drift apart.

/** The Connections list and its add-flow leaf; the section stamps the add verb with the leaf's control id. */
export const CONNECTIONS_LIST_SUB = "connections";
export const ADD_CONNECTION_SETTING = "add-connection";

/** The Model roles section and the leaves a deep link names, one per role row's picker. */
export const MODEL_ROLES_SUBCATEGORY_ID = "model-roles";
export const CHAT_MODEL_SETTING = "chat-model";
export const UTILITY_MODEL_SETTING = "utility-model";
export const EMBED_MODEL_SETTING = "embed-model";
export const RERANK_MODEL_SETTING = "rerank-model";

/** The utility and rerank role rows' names, which the Group tab's Smart picker names too. */
export const UTILITY_MODEL_LABEL = "Utility model";
export const RERANK_MODEL_LABEL = "Rerank model";

export const CONNECTIONS_CATALOG = {
  [CONNECTIONS_LIST_SUB]: {
    label: "Your connections",
    keywords: ["connection", "provider", "model", "key", "url", "openrouter", "anthropic", "vllm", "ollama", "claude"],
    teach: {
      summary:
        "Each connection is one provider + one model, with its own key or server URL. Your roles use these in rooms you host and for your work outside rooms. Shared-room turns use the room host's connections.",
      affects: ["which models your roles can pick from"],
    },
    settings: {
      [ADD_CONNECTION_SETTING]: {
        label: "Add a connection",
        keywords: ["add", "connection", "provider", "key", "url", "model"],
        teach: {
          summary: "Pick a provider, paste a key or a server URL, pick a model. The key is stored once and never shown again.",
          affects: ["the connections your roles can use"],
        },
      },
    },
  },
  [MODEL_ROLES_SUBCATEGORY_ID]: {
    label: "Model roles",
    keywords: ["chat", "embed", "rerank", "summarize", "utility", "image", "model", "provider"],
    teach: {
      summary:
        "Which of your connections each role uses: chat, the utility model, embeddings and the rest. These roles apply in rooms you host and to your work outside rooms. Shared-room turns use the room host's connections, frozen when the turn starts.",
      affects: ["the connection every role resolves to, for you"],
    },
    settings: {
      [CHAT_MODEL_SETTING]: {
        label: "Chat model",
        keywords: ["chat", "conversation", "provider"],
        teach: {
          summary: "The connection conversation turns use in rooms you host. In another host's shared room, turns use that host's connection.",
          affects: ["every turn you send"],
          related: [{ group: "connections", sub: CONNECTIONS_LIST_SUB, setting: ADD_CONNECTION_SETTING }],
        },
      },
      [UTILITY_MODEL_SETTING]: {
        label: UTILITY_MODEL_LABEL,
        keywords: ["summarize", "structured", "caption", "memory", "digest", "background"],
        teach: {
          summary: "Summaries, structured extraction and image captions run here. It must allow background work, or those quietly skip.",
          affects: ["memory digests, captions, extraction and the turn-arbiter"],
        },
      },
      [EMBED_MODEL_SETTING]: {
        label: "Text embedding model",
        keywords: ["embed", "vector", "search", "memory", "dimension"],
        teach: {
          summary: "The model that turns text into vectors. Memory recall, search and the corpus analyses all read from what it wrote.",
          affects: ["memory recall, search and corpus analysis quality", "the whole index: changing it means re-embedding"],
        },
      },
      [RERANK_MODEL_SETTING]: {
        label: RERANK_MODEL_LABEL,
        keywords: ["rerank", "relevance", "smart", "speaker", "order", "ranking"],
        teach: {
          summary: "Reorders retrieved results by relevance, and ranks the characters when a room's Smart speaker order picks who replies.",
          affects: ["who Smart picks to reply", "the order of retrieved results"],
        },
      },
    },
  },
  ["saved-keys"]: {
    label: "Saved keys",
    keywords: ["credential", "api key", "provider", "replace", "revoke", "remove"],
    teach: {
      summary: "The keys your connections reuse. A key is added from a connection; here you can replace or revoke it.",
      affects: ["every connection that uses that key"],
    },
  },
} as const satisfies CatalogGroup;
