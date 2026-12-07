import type { ZyfaiSDK } from "@zyfai/sdk";

export type CarryStrategy = "safe" | "degen" | "async";

/** Temporary structural bridge until the companion SDK minor release is published. */
export async function discoverCarry(sdk: ZyfaiSDK, params: { ltv: number; strategy: CarryStrategy }): Promise<unknown[]> {
  const candidate = sdk as unknown as {
    getCarryOpportunities?: (params: { ltv: number; strategy: CarryStrategy }) => Promise<unknown[]>;
  };
  if (typeof candidate.getCarryOpportunities !== "function") {
    throw new Error("Carry discovery requires the upcoming Zyfai SDK carry release");
  }
  return candidate.getCarryOpportunities(params);
}

/** Existing owner-authenticated carry page, not an ordinary deposit intent. */
export function carryPageUrl(base: string): string {
  const origin = new URL(base);
  if (origin.protocol !== "https:" || origin.username || origin.password) {
    throw new Error("Carry requires a configured HTTPS Zyfai signing origin");
  }
  return new URL("/carry", origin.origin).toString();
}
