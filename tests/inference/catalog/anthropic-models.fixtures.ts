// The Anthropic Models API answer (`GET /v1/models`) as the probe key read it, trimmed to the rows the catalog cases read
// (docs/law/anthropic-api-surface-replies.md, request req_011ChkwynVGrwnX7c99sx43E). Each row is verbatim.

/** The recorded rows, by id. */
export const RECORDED_ANTHROPIC_ROWS = {
  ["claude-haiku-5-5"]: {
    type: "model",
    id: "claude-haiku-5-5",
    ["display_name"]: "Claude Haiku 5.5",
    ["created_at"]: "2026-10-07T18:00:00Z",
    line: "haiku",
    ["max_input_tokens"]: 1_000_000,
    ["max_tokens"]: 128_000,
    capabilities: {
      batch: {
        supported: true,
      },
      citations: {
        supported: true,
      },
      ["code_execution"]: {
        supported: true,
      },
      ["context_management"]: {
        supported: true,
        ["clear_tool_uses_20250919"]: {
          supported: true,
        },
        ["clear_thinking_20251015"]: {
          supported: true,
        },
        ["compact_20260112"]: {
          supported: true,
        },
      },
      effort: {
        supported: true,
        low: {
          supported: true,
        },
        medium: {
          supported: true,
        },
        high: {
          supported: true,
        },
        xhigh: {
          supported: true,
        },
        max: {
          supported: true,
        },
      },
      ["image_input"]: {
        supported: true,
      },
      ["pdf_input"]: {
        supported: true,
      },
      ["server_tools"]: {
        supported: true,
        ["code_execution"]: {
          supported: true,
        },
        ["web_search"]: {
          supported: true,
        },
      },
      ["structured_outputs"]: {
        supported: true,
      },
      thinking: {
        supported: true,
        types: {
          enabled: {
            supported: false,
          },
          adaptive: {
            supported: true,
          },
          disabled: {
            supported: true,
          },
          ["between_tools"]: {
            supported: false,
          },
        },
      },
    },
    lifecycle: "active",
    ["deprecated_at"]: null,
    ["retires_at"]: null,
  },
  ["claude-sonnet-5-5"]: {
    type: "model",
    id: "claude-sonnet-5-5",
    ["display_name"]: "Claude Sonnet 5.5",
    ["created_at"]: "2026-09-28T00:00:00Z",
    line: "sonnet",
    ["max_input_tokens"]: 1_000_000,
    ["max_tokens"]: 128_000,
    capabilities: {
      batch: {
        supported: true,
      },
      citations: {
        supported: true,
      },
      ["code_execution"]: {
        supported: true,
      },
      ["context_management"]: {
        supported: true,
        ["clear_tool_uses_20250919"]: {
          supported: true,
        },
        ["clear_thinking_20251015"]: {
          supported: true,
        },
        ["compact_20260112"]: {
          supported: true,
        },
      },
      effort: {
        supported: true,
        low: {
          supported: true,
        },
        medium: {
          supported: true,
        },
        high: {
          supported: true,
        },
        xhigh: {
          supported: true,
        },
        max: {
          supported: true,
        },
      },
      ["image_input"]: {
        supported: true,
      },
      ["pdf_input"]: {
        supported: true,
      },
      ["server_tools"]: {
        supported: true,
        ["code_execution"]: {
          supported: true,
        },
        ["web_search"]: {
          supported: true,
        },
      },
      ["structured_outputs"]: {
        supported: true,
      },
      thinking: {
        supported: true,
        types: {
          enabled: {
            supported: false,
          },
          adaptive: {
            supported: true,
          },
          disabled: {
            supported: false,
          },
          ["between_tools"]: {
            supported: true,
          },
        },
      },
    },
    lifecycle: "active",
    ["deprecated_at"]: null,
    ["retires_at"]: null,
  },
  ["claude-opus-4-6"]: {
    type: "model",
    id: "claude-opus-4-6",
    ["display_name"]: "Claude Opus 4.6",
    ["created_at"]: "2026-02-04T00:00:00Z",
    line: "opus",
    ["max_input_tokens"]: 1_000_000,
    ["max_tokens"]: 128_000,
    capabilities: {
      batch: {
        supported: true,
      },
      citations: {
        supported: true,
      },
      ["code_execution"]: {
        supported: true,
      },
      ["context_management"]: {
        supported: true,
        ["clear_tool_uses_20250919"]: {
          supported: true,
        },
        ["clear_thinking_20251015"]: {
          supported: true,
        },
        ["compact_20260112"]: {
          supported: true,
        },
      },
      effort: {
        supported: true,
        low: {
          supported: true,
        },
        medium: {
          supported: true,
        },
        high: {
          supported: true,
        },
        xhigh: {
          supported: false,
        },
        max: {
          supported: true,
        },
      },
      ["image_input"]: {
        supported: true,
      },
      ["pdf_input"]: {
        supported: true,
      },
      ["server_tools"]: {
        supported: true,
        ["code_execution"]: {
          supported: true,
        },
        ["web_search"]: {
          supported: true,
        },
      },
      ["structured_outputs"]: {
        supported: true,
      },
      thinking: {
        supported: true,
        types: {
          enabled: {
            supported: true,
          },
          adaptive: {
            supported: true,
          },
          disabled: {
            supported: true,
          },
          ["between_tools"]: {
            supported: false,
          },
        },
      },
    },
    lifecycle: "active",
    ["deprecated_at"]: null,
    ["retires_at"]: null,
  },
  ["claude-opus-4-5-20251101"]: {
    type: "model",
    id: "claude-opus-4-5-20251101",
    ["display_name"]: "Claude Opus 4.5",
    ["created_at"]: "2025-11-24T00:00:00Z",
    line: "opus",
    ["max_input_tokens"]: 200_000,
    ["max_tokens"]: 64_000,
    capabilities: {
      batch: {
        supported: true,
      },
      citations: {
        supported: true,
      },
      ["code_execution"]: {
        supported: true,
      },
      ["context_management"]: {
        supported: true,
        ["clear_tool_uses_20250919"]: {
          supported: true,
        },
        ["clear_thinking_20251015"]: {
          supported: true,
        },
        ["compact_20260112"]: {
          supported: false,
        },
      },
      effort: {
        supported: true,
        low: {
          supported: true,
        },
        medium: {
          supported: true,
        },
        high: {
          supported: true,
        },
        xhigh: {
          supported: false,
        },
        max: {
          supported: false,
        },
      },
      ["image_input"]: {
        supported: true,
      },
      ["pdf_input"]: {
        supported: true,
      },
      ["server_tools"]: {
        supported: true,
        ["code_execution"]: {
          supported: true,
        },
        ["web_search"]: {
          supported: true,
        },
      },
      ["structured_outputs"]: {
        supported: true,
      },
      thinking: {
        supported: true,
        types: {
          enabled: {
            supported: true,
          },
          adaptive: {
            supported: false,
          },
          disabled: {
            supported: true,
          },
          ["between_tools"]: {
            supported: false,
          },
        },
      },
    },
    lifecycle: "deprecated",
    ["deprecated_at"]: "2026-11-23T18:30:00Z",
    ["retires_at"]: "2027-01-22T20:00:00Z",
  },
} as const;

/** The recorded page's envelope around `rows`. */
export function anthropicModelsPage(rows: readonly unknown[]): Record<string, unknown> {
  return { data: rows, ["has_more"]: false, ["first_id"]: null, ["last_id"]: null };
}
