import type { CatalogGroup } from "./types.ts";

// The ids another feature opens by address, so each lives here rather than in two features.

/** The Multi-user section: an invite's "open sharing settings" opens it. */
export const MULTI_USER_CONFIG_SUB = "multi-user";

/** The Character trust defaults section, its default-for-characters setting and its internet-media setting, which a chat row's
 *  trust notice opens. */
export const MEDIA_TRUST_CONFIG_SUB = "media-trust";
export const DEFAULT_HTML_STEP_CONFIG_SETTING = "default-html-step";
export const FORBID_EXTERNAL_MEDIA_CONFIG_SETTING = "forbid-external-media";

export const ADMIN_CATALOG = {
  [MEDIA_TRUST_CONFIG_SUB]: {
    label: "Character trust",
    keywords: ["security", "privacy", "safety", "media", "trust", "images"],
    teach: {
      summary:
        "What characters' content may do and load by default: the HTML step for characters on Inherit default, and whether their content loads internet media.",
      affects: ["message rendering security, deployment-wide"],
    },
    settings: {
      [DEFAULT_HTML_STEP_CONFIG_SETTING]: {
        label: "Default for characters",
        appKey: "defaultHtmlStep",
        keywords: ["html", "trust", "interactive", "cards", "scripts", "javascript", "sanitize"],
        teach: {
          summary:
            "The HTML step characters on Inherit default take: Plain text, Rich HTML or Interactive. Below Interactive, their cards and styled replies run no scripts. A character's own step wins over it.",
          affects: ["every account's message rendering and card scripts, deployment-wide"],
        },
      },
      [FORBID_EXTERNAL_MEDIA_CONFIG_SETTING]: {
        label: "Load internet media",
        appKey: "forbidExternalMedia",
        keywords: ["url", "image", "privacy", "ssrf", "tracking", "pixel"],
        teach: {
          summary: "Lets characters' content load images and media by internet URL. Off: no tracking pixels, no SSRF, no surprise fetches.",
          affects: ["every account's message rendering, deployment-wide"],
        },
      },
    },
  },
  [MULTI_USER_CONFIG_SUB]: {
    label: "Multi-user",
    keywords: ["auth", "login", "invite", "accounts", "humans", "discreet"],
    teach: {
      summary: "Multi-human controls for local mode: allow additional accounts and hide handles on the login screen.",
      affects: ["sign-up availability and login-screen privacy, deployment-wide"],
    },
    settings: {
      ["local-multi-user"]: {
        label: "Allow multiple humans (local mode)",
        appKey: "localMultiUser",
        teach: { summary: "Allows more than one human account in local mode.", affects: ["sign-up and rooms' member ceilings, deployment-wide"] },
      },
      ["discreet-login"]: {
        label: "Discreet login",
        appKey: "discreetLogin",
        teach: { summary: "Hides account handles on the login screen.", affects: ["the login screen only"] },
      },
    },
  },
  ["operations"]: {
    label: "Operations",
    keywords: ["jobs", "logging", "diagnostics"],
    teach: {
      summary: "Background-operations switches: corpus auto-indexing and server log verbosity.",
      affects: ["background indexing load and server log output, deployment-wide"],
    },
    settings: {
      ["corpus-autoindex"]: {
        label: "Background corpus indexing",
        appKey: "corpusAutoindex",
        keywords: ["index", "embeddings", "corpus", "background"],
        teach: { summary: "Keeps the corpus index warm in the background as content changes.", affects: ["background indexing load and search freshness"] },
      },
      ["log-level"]: {
        label: "Log level",
        appKey: "logLevel",
        keywords: ["logging", "verbosity", "debug", "trace"],
        teach: { summary: "How verbose the server log is.", affects: ["server logging only: never user data"] },
      },
    },
  },
  ["users"]: {
    label: "Users",
    keywords: ["accounts", "people", "members", "roles", "agents"],
    teach: {
      summary: "Account management: create local users, assign global roles, and revoke individual sessions.",
      affects: ["who can sign in and what each account may administer, deployment-wide"],
    },
    settings: {
      ["create-user"]: {
        label: "Create user",
        keywords: ["add", "invite", "account", "handle", "password"],
        teach: {
          summary: "Mint a local account with a handle and password. SSO deployments provision through the identity provider instead.",
          affects: ["who can sign in to this deployment"],
        },
      },
      ["user-roles"]: {
        label: "Roles & access",
        keywords: ["role", "admin", "owner", "promote", "demote", "disable", "enable"],
        teach: {
          summary: "Each account's global role: what it may administer, not what it may chat about.",
          affects: ["that account's reach across the whole deployment"],
        },
      },
      ["user-sessions"]: {
        label: "Sessions",
        keywords: ["devices", "revoke", "sign out", "kick", "password reset"],
        teach: { summary: "An account's live sessions, revocable one by one.", affects: ["that account's signed-in devices"] },
      },
    },
  },
  ["approvals"]: {
    label: "Approvals",
    keywords: ["pending", "approve", "sso", "oidc", "disabled", "grant access", "new users"],
    teach: {
      summary: "SSO sign-ins awaiting admin approval when the deployment requires it. Approve an account to let it finish signing in.",
      affects: ["who can finish signing in to this deployment"],
    },
    settings: {
      ["pending-accounts"]: {
        label: "Pending accounts",
        keywords: ["approve", "enable", "grant", "sso", "oidc", "awaiting"],
        teach: {
          summary: "SSO sign-ins awaiting approval when the deployment requires it. Approve to let the account in.",
          affects: ["who can finish signing in"],
        },
      },
    },
  },
  ["link-sso"]: {
    label: "Link SSO identity",
    keywords: ["sso", "oidc", "external id", "subject", "migrate", "mode switch", "link account", "orphan"],
    teach: {
      summary: "Attach an SSO identity to an existing local account so a mode switch keeps all its data without database surgery.",
      affects: ["accounts migrating between local and SSO sign-in"],
    },
    settings: {
      ["linkable-accounts"]: {
        label: "Linkable accounts",
        keywords: ["sso", "oidc", "external id", "subject", "link", "migrate"],
        teach: {
          summary: "Attach an SSO identity to an existing local account so a mode switch keeps its data. No database surgery.",
          affects: ["accounts migrating between local and SSO sign-in"],
        },
      },
    },
  },
  ["providers"]: {
    label: "Providers",
    keywords: ["providers", "custom provider", "endpoint", "base url", "server", "openai compatible", "api"],
    teach: {
      summary: "Add a provider every user can pick for a connection, without a plugin or a code change. Each user signs in with their own key.",
      affects: ["the provider list every user's connection picker shows"],
    },
  },
  ["model-catalog"]: {
    label: "Model catalog",
    keywords: ["models", "catalog", "sync", "refresh", "openrouter", "providers"],
    teach: {
      summary: "Refresh the model catalog from upstream providers so new models appear in the connection picker.",
      affects: ["the model list every connection picker shows, deployment-wide"],
    },
  },
  ["card-embeddings"]: {
    label: "Card embeddings",
    keywords: ["embeddings", "cards", "reindex", "vectors", "backfill", "characters"],
    teach: {
      summary: "Trigger a backfill of character-card embeddings so gallery similarity search and corpus analysis cover new or changed cards.",
      affects: ["character-card vector coverage for search and analysis"],
    },
  },
  ["global-settings"]: {
    label: "Global settings",
    keywords: ["settings", "keys", "values", "stored", "kv", "server-wide", "inspect"],
    teach: {
      summary: "The server-wide settings rows stored for this deployment, each with its value and the time it was last written.",
      affects: ["nothing: a read-only view of what is stored"],
    },
    settings: {
      ["stored-rows"]: {
        label: "Stored rows",
        keywords: ["key", "value", "updated", "kv"],
        teach: { summary: "Each stored global settings row with its value and last-written time.", affects: ["nothing: read-only"] },
      },
    },
  },
  ["memory-tuning"]: {
    label: "Memory tuning",
    keywords: ["memory", "recall", "digest", "consolidation", "summarizer", "rerank", "vector", "tiering"],
    teach: {
      summary: "Deployment-wide knobs for the memory pipeline: summarizer depth, consolidation thresholds, rerank weights and vector tiering.",
      affects: ["memory recall quality and compute cost, deployment-wide"],
    },
  },
  ["rate-limits"]: {
    label: "Rate limits",
    keywords: ["rate", "limit", "throttle", "requests", "login", "brute", "cap", "abuse"],
    teach: {
      summary: "Request throttling and login-attempt caps that protect the deployment from abuse and brute-force attacks.",
      affects: ["request throughput and sign-in security, deployment-wide"],
    },
  },
  ["system-tuning"]: {
    label: "System tuning",
    keywords: [
      "deadline",
      "transform",
      "budget",
      "window",
      "catalog",
      "refresh",
      "image",
      "quality",
      "variant",
      "databank",
      "upload",
      "presence",
      "penalty",
      "cache",
      "prompt cache",
      "depth",
      "breakpoint",
      "anthropic",
      "claude",
    ],
    teach: {
      summary: "Low-level deployment knobs: prompt-cache depth floor, summarize deadlines, transform budgets and catalog refresh intervals.",
      affects: ["cost, latency and cache behavior for the whole deployment"],
    },
    settings: {
      ["promptCacheMinDepth"]: {
        label: "Prompt-cache depth floor",
        appKey: "promptCacheMinDepth",
        keywords: ["cache", "depth", "breakpoint", "anthropic", "claude", "cost"],
        teach: {
          summary: "The shallowest prompt depth a cache breakpoint may sit at. Deeper floors trade cache hits for fewer billed cache writes.",
          affects: ["prompt-cache cost and hit rate on Anthropic connections"],
        },
      },
    },
  },
} as const satisfies CatalogGroup;
