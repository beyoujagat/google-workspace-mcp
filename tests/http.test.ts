import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { handleMcpHttpRequest } from "../src/http.js";
import { GET as healthGet } from "../api/health.js";

describe("HTTP / Vercel Serverless Endpoints", () => {
  const originalToken = process.env.MCP_AUTH_TOKEN;

  beforeEach(() => {
    process.env.MCP_AUTH_TOKEN = "test-secret-token";
  });

  afterEach(() => {
    if (originalToken === undefined) {
      delete process.env.MCP_AUTH_TOKEN;
    } else {
      process.env.MCP_AUTH_TOKEN = originalToken;
    }
  });

  it("health endpoint returns 200 ok", async () => {
    const res = await healthGet();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({ status: "ok", service: "google-workspace-mcp" });
  });

  it("returns 500 when MCP_AUTH_TOKEN is not configured", async () => {
    delete process.env.MCP_AUTH_TOKEN;
    const req = new Request("https://example.vercel.app/api/mcp", {
      method: "POST",
      headers: {
        Authorization: "Bearer test-secret-token",
      },
    });
    const res = await handleMcpHttpRequest(req);
    expect(res.status).toBe(500);
  });

  it("rejects missing or invalid Bearer tokens with 401", async () => {
    const noAuthReq = new Request("https://example.vercel.app/api/mcp", {
      method: "POST",
    });
    const noAuthRes = await handleMcpHttpRequest(noAuthReq);
    expect(noAuthRes.status).toBe(401);

    const wrongAuthReq = new Request("https://example.vercel.app/api/mcp", {
      method: "POST",
      headers: {
        Authorization: "Bearer wrong-token",
      },
    });
    const wrongAuthRes = await handleMcpHttpRequest(wrongAuthReq);
    expect(wrongAuthRes.status).toBe(401);
  });

  it("returns 405 for non-POST methods when authenticated", async () => {
    const req = new Request("https://example.vercel.app/api/mcp", {
      method: "GET",
      headers: {
        Authorization: "Bearer test-secret-token",
      },
    });
    const res = await handleMcpHttpRequest(req);
    expect(res.status).toBe(405);
    expect(res.headers.get("allow")).toBe("POST");
  });

  it("handles MCP initialize and tools/list over stateless Streamable HTTP", async () => {
    const initReq = new Request("https://example.vercel.app/api/mcp", {
      method: "POST",
      headers: {
        Authorization: "Bearer test-secret-token",
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-03-26",
          capabilities: {},
          clientInfo: { name: "vitest-client", version: "1.0.0" },
        },
      }),
    });

    const initRes = await handleMcpHttpRequest(initReq);
    expect(initRes.status).toBe(200);
    const initJson = await initRes.json();
    expect(initJson.result.serverInfo.name).toBe("google-workspace-mcp");

    const listReq = new Request("https://example.vercel.app/api/mcp", {
      method: "POST",
      headers: {
        Authorization: "Bearer test-secret-token",
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        "MCP-Protocol-Version": "2025-03-26",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 2,
        method: "tools/list",
        params: {},
      }),
    });

    const listRes = await handleMcpHttpRequest(listReq);
    expect(listRes.status).toBe(200);
    const listJson = await listRes.json();
    const toolNames = listJson.result.tools.map((t: { name: string }) => t.name);
    expect(toolNames).toContain("send_email");
    expect(toolNames).toContain("append_to_google_doc");
    expect(toolNames).toContain("reviewlens_authorization_status");
  });
});
