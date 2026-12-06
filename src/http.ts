import crypto from "node:crypto";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { AuthManager } from "./auth.js";
import { createMcpServer } from "./server.js";

function sha256(value: string): Buffer {
  return crypto.createHash("sha256").update(value, "utf8").digest();
}

function jsonRpcErrorResponse(
  status: number,
  code: number,
  message: string,
  extraHeaders?: Record<string, string>
): Response {
  return new Response(
    JSON.stringify({
      jsonrpc: "2.0",
      error: { code, message },
      id: null,
    }),
    {
      status,
      headers: {
        "Content-Type": "application/json",
        ...extraHeaders,
      },
    }
  );
}

/**
 * Verifies the Authorization: Bearer <token> header against MCP_AUTH_TOKEN
 * using a constant-time hash comparison.
 */
export function verifyBearerAuth(request: Request): Response | null {
  const expectedToken = process.env.MCP_AUTH_TOKEN?.trim();
  if (!expectedToken) {
    return jsonRpcErrorResponse(
      500,
      -32000,
      "Server authentication is not configured (MCP_AUTH_TOKEN is missing)."
    );
  }

  const authHeader = request.headers.get("authorization");
  const match = authHeader?.match(/^Bearer\s+(.+)$/i);
  const providedToken = match?.[1]?.trim();

  if (!providedToken) {
    return jsonRpcErrorResponse(401, -32000, "Unauthorized: Bearer token required.", {
      "WWW-Authenticate": "Bearer",
    });
  }

  const isValid = crypto.timingSafeEqual(sha256(providedToken), sha256(expectedToken));
  if (!isValid) {
    return jsonRpcErrorResponse(401, -32000, "Unauthorized: Invalid Bearer token.", {
      "WWW-Authenticate": "Bearer",
    });
  }

  return null;
}

/**
 * Handles an incoming Web Standard HTTP Request for the stateless MCP endpoint.
 */
export async function handleMcpHttpRequest(request: Request): Promise<Response> {
  const authError = verifyBearerAuth(request);
  if (authError) {
    return authError;
  }

  if (request.method !== "POST") {
    return jsonRpcErrorResponse(405, -32000, "Method not allowed.", {
      Allow: "POST",
    });
  }

  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  const server = createMcpServer(new AuthManager());

  try {
    await server.connect(transport);
    return await transport.handleRequest(request);
  } finally {
    await server.close();
  }
}
