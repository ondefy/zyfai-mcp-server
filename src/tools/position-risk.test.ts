import { describe, expect, it } from "vitest";
import { attachPositionRisk, capRows, positionSlots } from "./position-risk.js";

describe("capRows", () => {
  it("caps the list and reports the full total", () => {
    const capped = capRows([1, 2, 3, 4], 2);
    expect(capped).toEqual({ rows: [1, 2], total: 4, truncated: true });
  });
});

describe("positionSlots", () => {
  it("reads portfolio.positions", () => {
    expect(positionSlots({ portfolio: { positions: [{ pool: "A" }] } })).toEqual([
      { pool: "A" },
    ]);
  });
});

describe("attachPositionRisk", () => {
  const poolRisk = [
    { chain_id: 8453, protocol: "Morpho", pool: "Gauntlet USDC", severity: "high" },
    { chain_id: 1, protocol: "Morpho", pool: "Gauntlet USDC", severity: "none" },
  ];
  const status = [
    {
      chainId: 8453,
      protocolName: "Morpho",
      poolName: "Gauntlet USDC",
      healthScore: "healthy",
      riskLevel: "low",
      assessment: { assessmentLevel: "Good" },
    },
  ];

  it("matches a position to pool risk and status", () => {
    const [row] = attachPositionRisk(
      [{ chain: "base", protocol_name: "morpho", pool: "gauntlet usdc" }],
      poolRisk,
      status,
    );
    expect(row.matched).toBe(true);
    expect(row.poolRisk?.severity).toBe("high");
    expect(row.poolStatus?.assessment).toEqual({ assessmentLevel: "Good" });
  });

  it("leaves an unknown pool unmatched", () => {
    const [row] = attachPositionRisk(
      [{ chainId: 8453, protocol_name: "Aave", pool: "USDC" }],
      poolRisk,
      status,
    );
    expect(row.matched).toBe(false);
    expect(row.poolRisk).toBeNull();
    expect(row.poolStatus).toBeNull();
  });

  it("does not guess when the same pool exists on two chains", () => {
    const [row] = attachPositionRisk(
      [{ protocol_name: "Morpho", pool: "Gauntlet USDC" }],
      poolRisk,
      status,
    );
    expect(row.matched).toBe(false);
    expect(row.poolRisk).toBeNull();
  });
});
