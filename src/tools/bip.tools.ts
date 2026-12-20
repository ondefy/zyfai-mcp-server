import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { requireMcpAuth, scopeIncludes } from "../auth/request-context.js";
import type { BipStreamOptions } from "../services/bip-stream.js";
import { supportsBipChatSdk, type ZyfaiApiService } from "../services/zyfai-api.service.js";
import { READ_TOOL_ANNOTATIONS } from "./tool-annotations.js";
import { toolError, toolJsonContent } from "./tool-response.js";

const thesisFields = {
  proposal: z.string().trim().min(1).max(2500).describe("Thesis to review"),
  horizon: z.string().trim().min(1).max(100).describe("Investment horizon"),
  entryDate: z.string().datetime({ offset: true }).nullable().optional()
    .describe("Optional date-time context; not proof of an executed position"),
};

type McpProgressExtra = {
  _meta?: { progressToken?: string | number };
  signal?: AbortSignal;
  sendNotification?: (notification: {
    method: "notifications/progress";
    params: {
      progressToken: string | number;
      progress: number;
      total?: number;
      message?: string;
    };
  }) => Promise<void>;
};

function createProgressOptions(extra?: McpProgressExtra): BipStreamOptions | undefined {
  const progressToken = extra?._meta?.progressToken;
  if (progressToken === undefined || typeof extra?.sendNotification !== "function") {
    return undefined;
  }
  const sendNotification = extra.sendNotification.bind(extra);
  return {
    signal: extra.signal,
    onProgress: (event) => {
      void sendNotification({
        method: "notifications/progress",
        params: {
          progressToken,
          progress: event.step,
          ...(event.total !== undefined ? { total: event.total } : {}),
          message: event.label,
        },
      }).catch(() => undefined);
    },
  };
}

async function readBip(run: () => Promise<unknown>) {
  try {
    requireMcpAuth();
    if (!scopeIncludes("mcp:tools:read")) {
      return toolError("Missing scope mcp:tools:read");
    }
    return toolJsonContent(await run());
  } catch (error) {
    // Do not echo arbitrary API/provider errors, model inputs or credentials.
    const message = error instanceof Error ? error.message : "";
    if (message === "MCP authentication required") return toolError(message);
    if (message.startsWith("Rate limit exceeded")) {
      return toolError("Bip rate limit exceeded. Please try again later.");
    }
    if (message.startsWith("Forbidden") || message.startsWith("Unauthorized")) {
      return toolError("Bip access denied. Use an approved wallet with read permission.");
    }
    return toolError("Bip is unavailable. Please try again later.");
  }
}

/** Read-only, authenticated wrappers; all intelligence stays in zyfai-api. */
export function registerBipTools(
  server: McpServer, api: ZyfaiApiService, includeChat = supportsBipChatSdk(),
) {
  if (includeChat) {
    server.tool(
      "bip_chat",
      "Talk to the same Bip coordinator and specialist crew used by Zyfai's frontend. Read-only: never prepares signing intents or executes transactions. For write actions, use the separate authorised tools. Requires an approved authenticated wallet.",
      {
        message: z.string().trim().min(1).max(2000),
        history: z.array(z.object({
          role: z.enum(["user", "assistant"]),
          text: z.string().max(2000),
        })).max(10).optional().describe("Prior conversation; never include credentials or signing tickets"),
        clientCorrelationId: z.string().max(64).optional(),
      },
      READ_TOOL_ANNOTATIONS,
      async (input, extra) => {
        const progress = createProgressOptions(extra as McpProgressExtra);
        return readBip(() => (progress ? api.chatWithBip(input, progress) : api.chatWithBip(input)));
      },
    );
  }
  server.tool(
    "bip_list_agents",
    "Discover the available read-only Bip specialists and their roles. Requires an approved authenticated wallet.",
    {},
    READ_TOOL_ANNOTATIONS,
    async () => readBip(() => api.listBipAgents()),
  );
  server.tool(
    "bip_consult_specialist",
    "Ask one Bip specialist to review a thesis for the authenticated owner. Use an ID returned by bip_list_agents. Returns structured confidence, comments, gaps and evidence references or an unavailable review. Does not execute transactions.",
    {
      ...thesisFields,
      agent: z.string().trim().min(1).max(64).describe("Specialist ID from bip_list_agents"),
    },
    READ_TOOL_ANNOTATIONS,
    async (input, extra) => {
      const progress = createProgressOptions(extra as McpProgressExtra);
      return readBip(() =>
        progress ? api.consultBipSpecialist(input, progress) : api.consultBipSpecialist(input),
      );
    },
  );
  server.tool(
    "bip_review_thesis",
    "Ask the Bip crew to review one thesis in parallel for the authenticated owner. Returns individual reviews, evidence references, completed and unavailable counts. Confidence is a judgement, not a probability. Does not execute transactions.",
    thesisFields,
    READ_TOOL_ANNOTATIONS,
    async (input, extra) => {
      const progress = createProgressOptions(extra as McpProgressExtra);
      return readBip(() =>
        progress ? api.reviewBipThesis(input, progress) : api.reviewBipThesis(input),
      );
    },
  );
}
