import { describe, expect, it, vi } from "vitest";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ZyfaiApiService } from "../services/zyfai-api.service.js";
import {
  isAvailableCarryRoute,
  isAvailableOpportunity,
  onlyAvailableCarryRoutes,
  onlyLiveOpportunities,
} from "./live-opportunities.js";
import { registerRiskTools } from "./risk.tools.js";
import { registerCarryTools } from "./carry.tools.js";

describe("isAvailableOpportunity & onlyLiveOpportunities", () => {
  it("keeps only rows explicitly marked live (case-insensitive, trimmed) and available", () => {
    const filtered = onlyLiveOpportunities({
      success: true,
      data: [
        { poolName: "USDC", status: "live" },
        { poolName: "EURC", status: " LIVE " },
        { poolName: "NoStatus" },
        { poolName: "NullStatus", status: null },
        { poolName: "NumericStatus", status: 1 },
        { poolName: "EmptyStatus", status: "" },
        { poolName: "Varlamore", status: "not_live" },
        { poolName: "NotLiveSpaced", status: "not live" },
        { poolName: "Silo", status: "dead" },
        { poolName: "LockedPool", status: "live", locked: true },
        { poolName: "ZeroLiq", status: "live", liquidity: 0 },
        { poolName: "ZeroLiqUsd", status: "live", liquidityUsd: 0 },
        { poolName: "UnlockedLiquid", status: "live", locked: false, liquidity: 50000 },
      ],
    }) as { data: { poolName: string }[] };

    expect(filtered.data.map((row) => row.poolName)).toEqual([
      "USDC",
      "EURC",
      "UnlockedLiquid",
    ]);
  });

  it("filters top-level arrays and opportunities arrays", () => {
    expect(
      onlyLiveOpportunities([
        { poolName: "Live", status: "live" },
        { poolName: "Missing" },
      ]),
    ).toEqual([{ poolName: "Live", status: "live" }]);

    expect(
      onlyLiveOpportunities({
        opportunities: [
          { poolName: "Live", status: "live" },
          { poolName: "Locked", status: "live", locked: true },
        ],
      }),
    ).toEqual({
      opportunities: [{ poolName: "Live", status: "live" }],
    });
  });

  it("rejects non-object rows", () => {
    expect(isAvailableOpportunity(null)).toBe(false);
    expect(isAvailableOpportunity(undefined)).toBe(false);
    expect(isAvailableOpportunity("live")).toBe(false);
  });
});

describe("isAvailableCarryRoute & onlyAvailableCarryRoutes", () => {
  it("excludes non-executable, zero-liquidity, locked, or non-live carry routes", () => {
    const routes = [
      { id: "ok", borrow: { executable: true, liquidityUsd: 10000 }, lend: { liquidityUsd: 50000 } },
      { id: "non-exec", borrow: { executable: false, liquidityUsd: 10000 }, lend: { liquidityUsd: 50000 } },
      { id: "zero-borrow", borrow: { executable: true, liquidityUsd: 0 }, lend: { liquidityUsd: 50000 } },
      { id: "zero-lend", borrow: { executable: true, liquidityUsd: 10000 }, lend: { liquidityUsd: 0 } },
      { id: "locked", locked: true, borrow: { executable: true, liquidityUsd: 10000 } },
      { id: "not-live", status: "not_live", borrow: { executable: true, liquidityUsd: 10000 } },
      { id: "live-ok", status: "live", borrow: { executable: true, liquidityUsd: 10000 } },
    ];

    expect(onlyAvailableCarryRoutes(routes).map((r) => r.id)).toEqual([
      "ok",
      "live-ok",
    ]);
    expect(isAvailableCarryRoute(null)).toBe(false);
  });
});

describe("MCP opportunity tools enforce availability filtering", () => {
  it("list_opportunities excludes missing-status, non-live, locked, and zero-liquidity rows", async () => {
    const handlers = new Map<string, (...args: any[]) => Promise<any>>();
    const server = {
      tool: vi.fn((name, _desc, _schema, _annotations, handler) => {
        handlers.set(name, handler);
      }),
    };
    const api = {
      listOpportunities: vi.fn().mockResolvedValue({
        success: true,
        strategyType: "conservative",
        data: [
          { poolName: "LivePool", status: "live", apy: 5.2 },
          { poolName: "MissingStatusPool", apy: 9.9 },
          { poolName: "PausedPool", status: "not_live", apy: 8.1 },
          { poolName: "LockedPool", status: "live", locked: true, apy: 7.4 },
          { poolName: "DryPool", status: "live", liquidity: 0, apy: 6.8 },
        ],
      }),
    };

    registerRiskTools(server as unknown as McpServer, api as unknown as ZyfaiApiService);
    const result = await handlers.get("list_opportunities")!({
      strategy: "conservative",
      chainId: 8453,
      token: "USDC",
    });

    expect(result.structuredContent.rows).toEqual([
      { poolName: "LivePool", status: "live", apy: 5.2 },
    ]);
    expect(result.structuredContent.total).toBe(1);
  });

  it("find_carry_opportunities excludes non-executable carry routes", async () => {
    const handlers = new Map<string, (...args: any[]) => Promise<any>>();
    const server = {
      tool: vi.fn((name, _desc, _schema, _annotations, handler) => {
        handlers.set(name, handler);
      }),
    };
    const api = {
      getCarryOpportunities: vi.fn().mockResolvedValue([
        { id: "exec-1", borrow: { executable: true, liquidityUsd: 25000 }, lend: { liquidityUsd: 100000 } },
        { id: "non-exec-1", borrow: { executable: false, liquidityUsd: 25000 }, lend: { liquidityUsd: 100000 } },
      ]),
    };

    registerCarryTools(server as unknown as McpServer, api as unknown as ZyfaiApiService);
    const result = await handlers.get("find_carry_opportunities")!({
      ltv: 0.5,
      strategy: "conservative",
    });

    expect(result.structuredContent.routes.map((r: { id: string }) => r.id)).toEqual([
      "exec-1",
    ]);
  });
});
