#!/usr/bin/env node

import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { AuthManager } from "./auth.js";
import { createMcpServer } from "./server.js";

// Strict stdout discipline: redirect console.log to console.error (stderr)
// so that only valid MCP JSON-RPC frames are transmitted over stdout.
console.log = (...args: unknown[]) => {
  console.error("[google-workspace-mcp]", ...args);
};

async function main() {
  const authManager = new AuthManager();
  const server = createMcpServer(authManager);

  const transport = new StdioServerTransport();
  await server.connect(transport);

  process.stderr.write("[google-workspace-mcp] Server running on stdio transport.\n");
}

main().catch((err) => {
  process.stderr.write(`[google-workspace-mcp] Fatal error: ${err.message}\n`);
  process.exit(1);
});
