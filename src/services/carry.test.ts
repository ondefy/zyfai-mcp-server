import { describe, expect, it, vi } from "vitest";
import type { ZyfaiSDK } from "@zyfai/sdk";
import { carryPageUrl, discoverCarry } from "./carry.js";

describe("carry integration", () => {
  it("calls the SDK with the chosen tier and fractional LTV", async () => {
    const getCarryOpportunities = vi.fn().mockResolvedValue([{ id: "route" }]);
    const sdk = { getCarryOpportunities } as unknown as ZyfaiSDK;
    await expect(discoverCarry(sdk, { ltv: 0.5, strategy: "safe" })).resolves.toEqual([{ id: "route" }]);
    expect(getCarryOpportunities).toHaveBeenCalledWith({ ltv: 0.5, strategy: "safe" });
  });
  it("fails closed with an older SDK", async () => {
    await expect(discoverCarry({} as ZyfaiSDK, { ltv: 0.5, strategy: "safe" })).rejects.toThrow("SDK carry release");
  });
  it("links only to the configured HTTPS carry page", () => {
    expect(carryPageUrl("https://zyf.ai")).toBe("https://zyf.ai/carry");
    expect(() => carryPageUrl("http://zyf.ai")).toThrow();
  });
});
