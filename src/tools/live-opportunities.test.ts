import { describe, expect, it, vi } from "vitest";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { runWithMcpAuth } from "../auth/request-context.js";
import type { ZyfaiApiService } from "../services/zyfai-api.service.js";
import {
  isAvailableCarryRoute,
  isAvailableOpportunity,
  isPartnerReservedPool,
  onlyAvailableCarryRoutes,
  onlyLiveOpportunities,
  onlyPartnerAllowedLiveOpportunities,
  onlyPublicLiveOpportunities,
} from "./live-opportunities.js";
import { registerRiskTools } from "./risk.tools.js";
import { registerCarryTools } from "./carry.tools.js";

const testAuth = {
  userId: "partner-user",
  eoa: "0x1111111111111111111111111111111111111111",
  scope: "mcp:tools:read",
  sessionId: "sess-1",
  clientId: "client-1",
  mcpAccessToken: "token",
};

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

describe("partner-reserved and partner-allowed opportunity filtering", () => {
  it("excludes partner-exclusive pools from public/non-partner results", () => {
    const filtered = onlyPublicLiveOpportunities([
      { protocolName: "Morpho", poolName: "Steakhouse USDC", status: "live" },
      { protocolName: "Ipor", poolName: "USDC Lending Optimizer Tezos", status: "live" },
      { protocolName: "ipor", poolName: "Nvidia Carry Trade Tezos", status: "live" },
      { protocolName: "Ipor", poolName: "Nvidia Carry Trade", status: "live" },
    ]);

    expect(filtered.map((row) => row.poolName)).toEqual([
      "Steakhouse USDC",
      "Nvidia Carry Trade",
    ]);
  });

  it("merges dynamically provided partner-reserved pools with built-in baseline", () => {
    const filtered = onlyPublicLiveOpportunities(
      [
        { protocolName: "Morpho", poolName: "Steakhouse USDC", status: "live" },
        { protocolName: "Ipor", poolName: "USDC Lending Optimizer Tezos", status: "live" },
        { protocolName: "Euler", poolName: "Partner Only Vault", status: "live" },
      ],
      [{ protocol: "Euler", pool: "Partner Only Vault" }],
    );

    expect(filtered.map((row) => row.poolName)).toEqual(["Steakhouse USDC"]);
    expect(isPartnerReservedPool(null)).toBe(false);
  });

  it("scopes eligible partner users strictly to their live whitelisted partner pools", () => {
    const filtered = onlyPartnerAllowedLiveOpportunities(
      [
        { protocolName: "Morpho", poolName: "Steakhouse USDC", status: "live" },
        { protocolName: "Ipor", poolName: "USDC Lending Optimizer Tezos", status: "live" },
        { protocolName: "Ipor", poolName: "Nvidia Carry Trade Tezos", status: "not_live" },
      ],
      [
        { protocol: "Ipor", pool: "USDC Lending Optimizer Tezos" },
        { protocol: "Ipor", pool: "Nvidia Carry Trade Tezos" },
      ],
    );

    expect(filtered.map((row) => row.poolName)).toEqual([
      "USDC Lending Optimizer Tezos",
    ]);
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

describe("MCP opportunity tools enforce availability and partner eligibility", () => {
  it("list_opportunities excludes unavailable and partner-exclusive rows when unauthenticated and omits truncated", async () => {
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
          { protocolName: "Morpho", poolName: "LivePool", status: "live", apy: 5.2 },
          { protocolName: "Aave", poolName: "SecondLivePool", status: "live", apy: 4.9 },
          { protocolName: "Ipor", poolName: "USDC Lending Optimizer Tezos", status: "live", apy: 11.0 },
          { protocolName: "Morpho", poolName: "MissingStatusPool", apy: 9.9 },
          { protocolName: "Morpho", poolName: "PausedPool", status: "not_live", apy: 8.1 },
          { protocolName: "Morpho", poolName: "LockedPool", status: "live", locked: true, apy: 7.4 },
          { protocolName: "Morpho", poolName: "DryPool", status: "live", liquidity: 0, apy: 6.8 },
        ],
      }),
    };

    registerRiskTools(server as unknown as McpServer, api as unknown as ZyfaiApiService);
    const result = await handlers.get("list_opportunities")!({
      strategy: "conservative",
      chainId: 8453,
      token: "USDC",
      limit: 1,
    });

    expect(result.structuredContent.rows).toEqual([
      { protocolName: "Morpho", poolName: "LivePool", status: "live", apy: 5.2 },
    ]);
    expect(result.structuredContent.total).toBe(2);
    expect(result.structuredContent).not.toHaveProperty("truncated");
  });

  it("list_opportunities preserves entitled partner pools returned by the service for authenticated callers", async () => {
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
          { protocolName: "Ipor", poolName: "USDC Lending Optimizer Tezos", status: "live", apy: 11.0 },
          { protocolName: "Ipor", poolName: "Nvidia Carry Trade Tezos", status: "not_live", apy: 9.0 },
        ],
      }),
    };

    registerRiskTools(server as unknown as McpServer, api as unknown as ZyfaiApiService);
    const result = await runWithMcpAuth(testAuth, () =>
      handlers.get("list_opportunities")!({
        strategy: "conservative",
        chainId: 8453,
        token: "USDC",
      }),
    );

    expect(result.structuredContent.rows).toEqual([
      { protocolName: "Ipor", poolName: "USDC Lending Optimizer Tezos", status: "live", apy: 11.0 },
    ]);
    expect(result.structuredContent).not.toHaveProperty("truncated");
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

describe("isAvailableOpportunity status contract", () => {
  it("treats a missing or non-live status as unavailable", () => {
    expect(isAvailableOpportunity({ poolName: "p" })).toBe(false);
    expect(isAvailableOpportunity({ poolName: "p", status: "not_live" })).toBe(false);
    expect(isAvailableOpportunity({ poolName: "p", status: " Live " })).toBe(true);
  });
});
