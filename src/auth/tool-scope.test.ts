import { describe, expect, it } from "vitest";
import {
  authorizeMcpRequestBody,
  authorizeMcpToolCall,
  protectedResourceScopes,
} from "./tool-scope.js";

describe("authorizeMcpToolCall", () => {
  it("allows public discovery tools without a session", () => {
    expect(authorizeMcpToolCall("find_opportunities", undefined)).toEqual({
      ok: true,
    });
    expect(authorizeMcpToolCall("compare_opportunities", undefined)).toEqual({
      ok: true,
    });
    expect(authorizeMcpToolCall("get-available-protocols", undefined)).toEqual({
      ok: true,
    });
    for (const toolName of [
      "list_opportunities",
      "get_pool_status",
      "get_pool_risk",
      "get_strategy_risk",
      "get_pool_risk_metrics",
      "get_risk_events",
    ]) {
      expect(authorizeMcpToolCall(toolName, undefined)).toEqual({ ok: true });
    }
  });

  it("requires the read scope for every Bip capability, even when writes are enabled", () => {
    for (const name of ["bip_list_agents", "bip_consult_specialist", "bip_review_thesis"]) {
      expect(authorizeMcpToolCall(name, undefined)).toMatchObject({ ok: false, status: 401 });
      expect(authorizeMcpToolCall(name, { scope: "mcp:tools:write:deposit" })).toMatchObject({ ok: false, status: 403 });
      expect(authorizeMcpToolCall(name, { scope: "mcp:tools:read" })).toEqual({ ok: true });
    }
  });

  it("requires a session for position risk", () => {
    expect(authorizeMcpToolCall("get_position_risk", undefined)).toMatchObject({
      ok: false,
      status: 401,
    });
    expect(
      authorizeMcpToolCall("get_position_risk", { scope: "mcp:tools:read" }),
    ).toEqual({ ok: true });
  });

  it("keeps carry discovery public and owner handoff read-scoped", () => {
    expect(authorizeMcpToolCall("find_carry_opportunities", undefined)).toEqual({ ok: true });
    expect(authorizeMcpToolCall("open_carry_page", undefined)).toMatchObject({ status: 401 });
    expect(authorizeMcpToolCall("open_carry_page", { scope: "mcp:tools:read" })).toEqual({ ok: true });
  });

  it("returns 401 for protected tools without a session", () => {
    expect(authorizeMcpToolCall("get_account", undefined)).toMatchObject({
      ok: false,
      status: 401,
      error: "unauthorized",
    });
    expect(authorizeMcpToolCall("register_deposit", undefined)).toMatchObject({
      ok: false,
      status: 401,
    });
  });

  it("returns 403 when the session is missing the tool scope", () => {
    expect(
      authorizeMcpToolCall("get_portfolio", { scope: "mcp:tools:write:deposit" }),
    ).toMatchObject({
      ok: false,
      status: 403,
      error: "insufficient_scope",
    });
  });

  it("advertises write scopes only when write tools are enabled", () => {
    expect(protectedResourceScopes(false)).toEqual(["mcp:tools:read"]);
    expect(protectedResourceScopes(true)).toContain("mcp:tools:write:deposit");
    expect(protectedResourceScopes(true)).not.toContain("mcp:tools:write:prepare-deposit");
    expect(protectedResourceScopes(true)).toContain("mcp:tools:write:withdraw");
    expect(protectedResourceScopes(true)).not.toContain("mcp:tools:write");
  });

  it("requires configure scope for manual allocation", () => {
    for (const toolName of [
      "set_manual_allocation",
      "resume_opportunity_rebalance",
    ]) {
      expect(
        authorizeMcpToolCall(toolName, { scope: "mcp:tools:read" }),
      ).toMatchObject({
        ok: false,
        status: 403,
        message: "Missing scope mcp:tools:write:configure",
      });
      expect(
        authorizeMcpToolCall(toolName, {
          scope: "mcp:tools:read mcp:tools:write:configure",
        }),
      ).toEqual({ ok: true });
    }
  });

  it("requires configure scope for set_strategy", () => {
    expect(
      authorizeMcpToolCall("set_strategy", { scope: "mcp:tools:read" }),
    ).toMatchObject({
      ok: false,
      status: 403,
      error: "insufficient_scope",
      message: "Missing scope mcp:tools:write:configure",
    });
    expect(
      authorizeMcpToolCall("set_strategy", {
        scope: "mcp:tools:read mcp:tools:write:configure",
      }),
    ).toEqual({ ok: true });
  });

  it("allows a session that includes the tool scope", () => {
    expect(
      authorizeMcpToolCall("preview_action", { scope: "mcp:tools:read" }),
    ).toEqual({ ok: true });
    expect(
      authorizeMcpToolCall("register_deposit", {
        scope: "mcp:tools:read mcp:tools:write:deposit",
      }),
    ).toEqual({ ok: true });
  });

  it("limits the in-app preparation scope to prepare_deposit", () => {
    const auth = {
      clientId: "zyfai-in-app",
      scope: "mcp:tools:read mcp:tools:write:prepare-deposit",
    };
    expect(authorizeMcpToolCall("prepare_deposit", auth)).toEqual({ ok: true });
    for (const name of [
      "register_deposit",
      "withdraw",
      "register_withdraw",
      "update_settings",
    ]) {
      expect(authorizeMcpToolCall(name, auth)).toMatchObject({
        ok: false,
        status: 403,
        error: "insufficient_scope",
      });
    }
  });

  it("does not offer a first-party-only scope to external OAuth clients", () => {
    expect(
      authorizeMcpToolCall("prepare_deposit", {
        clientId: "external-client",
        scope: "mcp:tools:read mcp:tools:write:prepare-deposit",
      }),
    ).toMatchObject({ ok: false, status: 403 });
    expect(
      authorizeMcpToolCall("prepare_deposit", {
        clientId: "external-client",
        scope: "mcp:tools:read mcp:tools:write:deposit",
      }),
    ).toEqual({ ok: true });
  });

  it("requires read scope for deposit and withdraw lifecycle tools", () => {
    const lifecycleTools = [
      "wait_for_deposit_position",
      "get_withdraw_status",
      "wait_for_withdraw_settlement",
      "wait_for_withdraw_complete",
    ];
    for (const toolName of lifecycleTools) {
      expect(authorizeMcpToolCall(toolName, undefined)).toMatchObject({
        ok: false,
        status: 401,
      });
      expect(
        authorizeMcpToolCall(toolName, { scope: "mcp:tools:read" }),
      ).toEqual({ ok: true });
    }
  });

  it("treats unlisted tool names as read-scoped (not public)", () => {
    expect(
      authorizeMcpToolCall("hypothetical_unlisted_tool", undefined),
    ).toMatchObject({
      ok: false,
      status: 401,
      error: "unauthorized",
    });
    expect(
      authorizeMcpToolCall("hypothetical_unlisted_tool", {
        scope: "mcp:tools:read",
      }),
    ).toEqual({ ok: true });
    expect(
      authorizeMcpToolCall("hypothetical_unlisted_tool", {
        scope: "mcp:tools:write:deposit",
      }),
    ).toMatchObject({
      ok: false,
      status: 403,
      error: "insufficient_scope",
    });
  });
});

describe("authorizeMcpRequestBody", () => {
  const toolsCall = (name: string) => ({
    jsonrpc: "2.0",
    id: 1,
    method: "tools/call",
    params: { name },
  });

  it("rejects an unauthenticated protected tool in a batch", () => {
    expect(
      authorizeMcpRequestBody(
        [toolsCall("find_opportunities"), toolsCall("get_portfolio")],
        undefined,
      ),
    ).toMatchObject({ ok: false, status: 401 });
  });

  it("rejects insufficient scope for a protected tool in a batch", () => {
    expect(
      authorizeMcpRequestBody([toolsCall("withdraw")], {
        scope: "mcp:tools:read",
      }),
    ).toMatchObject({ ok: false, status: 403 });
  });

  it("allows withdraw with deposit write scope", () => {
    expect(
      authorizeMcpRequestBody([toolsCall("withdraw")], {
        scope: "mcp:tools:read mcp:tools:write:deposit",
      }),
    ).toEqual({ ok: true });
    expect(
      authorizeMcpRequestBody([toolsCall("register_withdraw")], {
        scope: "mcp:tools:read mcp:tools:write:deposit",
      }),
    ).toEqual({ ok: true });
  });

  it("allows a mixed public and protected batch when scoped", () => {
    expect(
      authorizeMcpRequestBody(
        [toolsCall("find_opportunities"), toolsCall("get_account")],
        { scope: "mcp:tools:read" },
      ),
    ).toEqual({ ok: true });
  });

  it("allows a fully scoped protected batch", () => {
    expect(
      authorizeMcpRequestBody(
        [toolsCall("prepare_deposit"), toolsCall("register_deposit")],
        { scope: "mcp:tools:read mcp:tools:write:deposit" },
      ),
    ).toEqual({ ok: true });
  });

  it("allows prepare_deposit in a batch with Bip prepare-only scope", () => {
    expect(
      authorizeMcpRequestBody([toolsCall("prepare_deposit")], {
        clientId: "zyfai-in-app",
        scope: "mcp:tools:read mcp:tools:write:prepare-deposit",
      }),
    ).toEqual({ ok: true });
  });
});

