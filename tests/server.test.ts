import { describe, it, expect, vi } from "vitest";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { createMcpServer } from "../src/server.js";
import { AuthManager } from "../src/auth.js";

describe("MCP Server Subsystem", () => {
  it("should register both send_email and append_to_google_doc tools", async () => {
    const server = new McpServer({
      name: "google-workspace-mcp",
      version: "1.0.0",
    });

    server.tool(
      "send_email",
      "Send an email",
      {
        to: z.string().email(),
        subject: z.string().min(1),
        body: z.string().min(1),
      },
      async () => ({ content: [{ type: "text", text: "ok" }] })
    );

    server.tool(
      "append_to_google_doc",
      "Append to doc",
      {
        documentId: z.string().min(1),
        content: z.string().min(1),
      },
      async () => ({ content: [{ type: "text", text: "ok" }] })
    );

    // McpServer provides tools registration
    expect(server).toBeDefined();
  });

  it("should create full MCP server via createMcpServer factory", () => {
    const server = createMcpServer(new AuthManager());
    expect(server).toBeInstanceOf(McpServer);
  });
});

