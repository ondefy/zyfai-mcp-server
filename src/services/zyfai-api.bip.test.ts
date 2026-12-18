import { describe, expect, it, vi } from "vitest";
import { runWithMcpAuth } from "../auth/request-context.js";
import { ZyfaiSDK } from "@zyfai/sdk";
import { supportsBipSdk, ZyfaiApiService } from "./zyfai-api.service.js";

const auth = {
  userId: "owner-id", eoa: "0x1111111111111111111111111111111111111111",
  scope: "mcp:tools:read", sessionId: "session", clientId: "client",
  mcpAccessToken: "test-token",
};
const thesis = { proposal: "Review the vault", horizon: "30 days" };

describe("ZyfaiApiService Bip adapter", () => {
  it("advertises Bip only when the installed SDK has the capability getter", () => {
    const prototype = ZyfaiSDK.prototype;
    const original = Object.getOwnPropertyDescriptor(prototype, "bip");
    try {
      Reflect.deleteProperty(prototype, "bip");
      expect(supportsBipSdk()).toBe(false);
      Object.defineProperty(prototype, "bip", { configurable: true, get: () => ({}) });
      expect(supportsBipSdk()).toBe(true);
    } finally {
      if (original) Object.defineProperty(prototype, "bip", original);
      else Reflect.deleteProperty(prototype, "bip");
    }
  });

  it("resolves the authenticated SDK per request, and fails closed before SDK exchange without permission", async () => {
    const service = new ZyfaiApiService();
    const bip = {
      chat: vi.fn().mockResolvedValue({ turnId: "chat-1" }),
      listAgents: vi.fn().mockResolvedValue({ agents: [] }),
      consultSpecialist: vi.fn().mockResolvedValue({ completed: 1 }),
      reviewThesis: vi.fn().mockResolvedValue({ completed: 5 }),
    };
    const getSdk = vi.spyOn(service, "getAuthenticatedSDK").mockResolvedValue({ bip } as never);
    await expect(service.listBipAgents()).rejects.toThrow("authentication required");
    await expect(runWithMcpAuth({ ...auth, scope: "mcp:tools:write:deposit" }, () => service.listBipAgents())).rejects.toThrow("Missing scope");
    expect(getSdk).not.toHaveBeenCalled();
    await runWithMcpAuth(auth, async () => {
      await service.chatWithBip({ message: "Review risk" });
      await service.listBipAgents();
      await service.consultBipSpecialist({ agent: "anchor", ...thesis });
      await service.reviewBipThesis(thesis);
    });
    expect(getSdk).toHaveBeenCalledTimes(4);
    expect(bip.chat).toHaveBeenCalledWith({ message: "Review risk" });
    expect(bip.listAgents).toHaveBeenCalledWith();
    expect(bip.consultSpecialist).toHaveBeenCalledWith({ agent: "anchor", ...thesis });
    expect(bip.reviewThesis).toHaveBeenCalledWith(thesis);
  });

  it("does not use a public fallback when an older specialist SDK lacks chat", async () => {
    const service = new ZyfaiApiService();
    const bip = { listAgents: vi.fn(), consultSpecialist: vi.fn(), reviewThesis: vi.fn() };
    vi.spyOn(service, "getAuthenticatedSDK").mockResolvedValue({ bip } as never);
    await expect(runWithMcpAuth(auth, () => service.chatWithBip({ message: "Risk" })))
      .rejects.toThrow("Bip chat SDK capability is unavailable");
  });

  it("does not fall back to a public SDK or HTTP call when the installed SDK has no Bip methods", async () => {
    const service = new ZyfaiApiService();
    vi.spyOn(service, "getAuthenticatedSDK").mockResolvedValue({} as never);
    await expect(runWithMcpAuth(auth, () => service.listBipAgents())).rejects.toThrow("Bip SDK capabilities are unavailable");
  });
});
