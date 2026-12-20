import { describe, it, expect, vi, beforeEach } from "vitest";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { runWithMcpAuth } from "../auth/request-context.js";
import type { ZyfaiApiService } from "../services/zyfai-api.service.js";
import { registerBipTools } from "./bip.tools.js";

const auth = {
  userId: "owner-id", eoa: "0x1111111111111111111111111111111111111111",
  scope: "mcp:tools:read", sessionId: "session", clientId: "client",
  mcpAccessToken: "test-token",
};

describe("Bip MCP tools", () => {
  const handlers = new Map<string, (...args: any[]) => Promise<any>>();
  const schemas = new Map<string, Record<string, any>>();
  const server = {
    tool: vi.fn((name, _description, schema, annotations, handler) => {
      schemas.set(name, schema);
      handlers.set(name, handler);
      expect(annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false });
    }),
  };
  const partial = { completed: 0, unavailable: 1, reviews: [{ agent: "anchor", status: "unavailable" }] };
  const api = {
    chatWithBip: vi.fn().mockResolvedValue({ turnId: "turn-1", text: "Reviewed", activity: [], missingFields: [] }),
    listBipAgents: vi.fn().mockResolvedValue({ agents: [{ id: "anchor" }] }),
    consultBipSpecialist: vi.fn().mockResolvedValue(partial),
    reviewBipThesis: vi.fn().mockResolvedValue(partial),
  };
  const thesis = { proposal: "Review vault exposure", horizon: "30 days" };
  beforeEach(() => {
    vi.clearAllMocks();
    handlers.clear();
    schemas.clear();
    registerBipTools(server as unknown as McpServer, api as unknown as ZyfaiApiService, true);
  });

  it("passes structured results and partial reviews through without inventing a score", async () => {
    await runWithMcpAuth(auth, async () => {
      expect(await handlers.get("bip_list_agents")!()).toMatchObject({ structuredContent: { agents: [{ id: "anchor" }] } });
      expect(await handlers.get("bip_consult_specialist")!({ agent: "anchor", ...thesis })).toMatchObject({ structuredContent: partial });
      expect(await handlers.get("bip_review_thesis")!(thesis)).toMatchObject({ structuredContent: partial });
    });
    expect(api.listBipAgents).toHaveBeenCalledWith();
    expect(api.consultBipSpecialist).toHaveBeenCalledWith({ agent: "anchor", ...thesis });
    expect(api.reviewBipThesis).toHaveBeenCalledWith(thesis);
  });

  it("uses the read-only chat adapter, with bounded history and no owner override", async () => {
    const chat = { message: "Review risk", history: [{ role: "user", text: "My portfolio" }] };
    expect(await runWithMcpAuth(auth, () => handlers.get("bip_chat")!(chat))).toMatchObject({
      structuredContent: { turnId: "turn-1", text: "Reviewed" },
    });
    expect(api.chatWithBip).toHaveBeenCalledWith(chat);
  });

  it("retains specialist registration with an older SDK", () => {
    handlers.clear();
    registerBipTools(server as unknown as McpServer, api as unknown as ZyfaiApiService, false);
    expect(handlers.has("bip_chat")).toBe(false);
    expect(handlers.has("bip_list_agents")).toBe(true);
  });

  it("does not accept an owner override or simulation mode", () => {
    for (const schema of schemas.values()) {
      expect(schema).not.toHaveProperty("userAddress");
      expect(schema).not.toHaveProperty("walletAddress");
      expect(schema).not.toHaveProperty("simulation");
    }
  });

  it("fails closed for missing session or read scope before calling the SDK", async () => {
    for (const handler of handlers.values()) {
      expect(await handler(thesis)).toMatchObject({ isError: true });
      expect(await runWithMcpAuth({ ...auth, scope: "mcp:tools:write:deposit" }, () => handler(thesis))).toMatchObject({ isError: true });
    }
    expect(api.chatWithBip).not.toHaveBeenCalled();
    expect(api.listBipAgents).not.toHaveBeenCalled();
    expect(api.consultBipSpecialist).not.toHaveBeenCalled();
    expect(api.reviewBipThesis).not.toHaveBeenCalled();
  });

  it("does not expose raw provider errors to the MCP host", async () => {
    api.reviewBipThesis.mockRejectedValueOnce(new Error("internal-secret"));
    const response = await runWithMcpAuth(auth, () => handlers.get("bip_review_thesis")!(thesis));
    expect(response).toMatchObject({ isError: true });
    expect(JSON.stringify(response)).not.toContain("internal-secret");
  });

  it("forwards backend progress events as MCP notifications/progress when progressToken is supplied", async () => {
    const sendNotification = vi.fn().mockResolvedValue(undefined);
    api.reviewBipThesis.mockImplementationOnce(async (_input: unknown, options?: { onProgress?: (event: any) => void }) => {
      options?.onProgress?.({
        type: "progress",
        step: 1,
        total: 5,
        phase: "specialists",
        label: "Consulting Scout, Flux, Pulse, Anchor, and Jinx…",
      });
      options?.onProgress?.({
        type: "progress",
        step: 2,
        total: 5,
        phase: "specialists",
        label: "Waiting on Jinx (4/5 done)…",
      });
      return partial;
    });

    const response = await runWithMcpAuth(auth, () =>
      handlers.get("bip_review_thesis")!(thesis, {
        _meta: { progressToken: "tok-42" },
        sendNotification,
      }),
    );

    expect(response).toMatchObject({ structuredContent: partial });
    expect(sendNotification).toHaveBeenCalledTimes(2);
    expect(sendNotification).toHaveBeenNthCalledWith(1, {
      method: "notifications/progress",
      params: {
        progressToken: "tok-42",
        progress: 1,
        total: 5,
        message: "Consulting Scout, Flux, Pulse, Anchor, and Jinx…",
      },
    });
    expect(sendNotification).toHaveBeenNthCalledWith(2, {
      method: "notifications/progress",
      params: {
        progressToken: "tok-42",
        progress: 2,
        total: 5,
        message: "Waiting on Jinx (4/5 done)…",
      },
    });
  });
});
