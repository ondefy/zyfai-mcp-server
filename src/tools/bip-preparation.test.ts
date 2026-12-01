import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { describe, expect, it, vi } from "vitest";
import { runWithMcpAuth } from "../auth/request-context.js";
import type { ZyfaiApiService } from "../services/zyfai-api.service.js";
import { registerAgentWriteTools } from "./agent-write.tools.js";

const preparation = "mcp:tools:read mcp:tools:write:prepare-deposit";

describe("Bip preparation tool boundary", () => {
  it.each([
    ["external-client", preparation, false],
    ["zyfai-in-app", preparation, true],
    ["external-client", "mcp:tools:read mcp:tools:write:deposit", true],
  ])(
    "checks client and scope in the tool callback (%s, %s)",
    async (clientId, scope, permitted) => {
      let prepare!: (params: unknown) => Promise<any>;
      const server = {
        tool: (name: string, ...args: unknown[]) => {
          if (name === "prepare_deposit")
            prepare = args.at(-1) as typeof prepare;
        },
      };
      const prepareDeposit = vi.fn().mockResolvedValue({ transfer: {} });
      const createAgentDepositIntent = vi.fn().mockResolvedValue({
        data: {
          actionId: "act-1",
          signingTicket: "ticket-1",
        },
      });
      registerAgentWriteTools(
        server as unknown as McpServer,
        {
          prepareDeposit,
          createAgentDepositIntent,
        } as unknown as ZyfaiApiService,
      );
      const result = await runWithMcpAuth(
        {
          userId: "user-1",
          eoa: "0x1111111111111111111111111111111111111111",
          clientId,
          scope,
          sessionId: "session-1",
          mcpAccessToken: "test-token",
        },
        () => prepare({ chainId: 8453, amount: "100", asset: "USDC" }),
      );
      if (permitted) {
        expect(result.isError).not.toBe(true);
        expect(prepareDeposit).toHaveBeenCalledOnce();
        expect(createAgentDepositIntent).toHaveBeenCalledOnce();
      } else {
        expect(result.isError).toBe(true);
        expect(prepareDeposit).not.toHaveBeenCalled();
        expect(createAgentDepositIntent).not.toHaveBeenCalled();
      }
    },
  );
});
