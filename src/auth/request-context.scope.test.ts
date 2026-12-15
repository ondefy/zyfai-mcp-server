import { describe, expect, it } from "vitest";
import { runWithMcpAuth, scopeAllowsPrepareDeposit } from "./request-context.js";

const authBase = {
  userId: "u1",
  eoa: "0xabc",
  sessionId: "s1",
  clientId: "zyfai-in-app",
  mcpAccessToken: "token",
};

describe("scopeAllowsPrepareDeposit", () => {
  it("allows Bip prepare-only scope", () => {
    const allowed = runWithMcpAuth(
      {
        ...authBase,
        scope: "mcp:tools:read mcp:tools:write:prepare-deposit",
      },
      () => scopeAllowsPrepareDeposit(),
    );
    expect(allowed).toBe(true);
  });

  it("allows full deposit scope", () => {
    const allowed = runWithMcpAuth(
      {
        ...authBase,
        scope: "mcp:tools:read mcp:tools:write:deposit",
      },
      () => scopeAllowsPrepareDeposit(),
    );
    expect(allowed).toBe(true);
  });

  it("denies read-only scope", () => {
    const allowed = runWithMcpAuth(
      { ...authBase, scope: "mcp:tools:read" },
      () => scopeAllowsPrepareDeposit(),
    );
    expect(allowed).toBe(false);
  });
});