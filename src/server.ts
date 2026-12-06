import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { AuthManager } from "./auth.js";
import { sendEmail } from "./gmail.js";
import { appendToGoogleDoc } from "./docs.js";
import { registerReviewLensTools } from "./reviewlens.js";
import {
  sendEmailSchema,
  appendDocSchema,
  formatErrorResponse,
} from "./validation.js";

/**
 * Creates and configures an McpServer instance with all Google Workspace and ReviewLens tools.
 */
export function createMcpServer(authManager: AuthManager = new AuthManager()): McpServer {
  const server = new McpServer({
    name: "google-workspace-mcp",
    version: "1.0.0",
  });

  // Tool 1: send_email
  server.tool(
    "send_email",
    "Send a single plain-text email from the authenticated Google account.",
    {
      to: z
        .string()
        .min(1)
        .describe("Recipient email address (e.g. user@example.com)"),
      subject: z
        .string()
        .min(1)
        .describe("Subject line of the email"),
      body: z
        .string()
        .min(1)
        .describe("Plain text body of the email"),
    },
    async ({ to, subject, body }) => {
      try {
        const validated = sendEmailSchema.parse({ to, subject, body });
        const authClient = await authManager.getAuthenticatedClient();
        const result = await sendEmail(validated, authClient);

        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(result, null, 2),
            },
          ],
          isError: !result.success,
        };
      } catch (err: any) {
        const errorResponse = formatErrorResponse(
          "EXECUTION_ERROR",
          err.message || "Failed to execute send_email."
        );
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(errorResponse, null, 2),
            },
          ],
          isError: true,
        };
      }
    }
  );

  // Tool 2: append_to_google_doc
  server.tool(
    "append_to_google_doc",
    "Append plain text to the end of an existing Google Doc without deleting or overwriting existing content.",
    {
      documentId: z
        .string()
        .min(1)
        .describe("Google Doc ID or full docs.google.com URL"),
      content: z
        .string()
        .min(1)
        .describe("Plain text content to append to the document"),
    },
    async ({ documentId, content }) => {
      try {
        const validated = appendDocSchema.parse({ documentId, content });
        const authClient = await authManager.getAuthenticatedClient();
        const result = await appendToGoogleDoc(validated, authClient);

        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(result, null, 2),
            },
          ],
          isError: !result.success,
        };
      } catch (err: any) {
        const errorResponse = formatErrorResponse(
          "EXECUTION_ERROR",
          err.message || "Failed to execute append_to_google_doc."
        );
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(errorResponse, null, 2),
            },
          ],
          isError: true,
        };
      }
    }
  );

  registerReviewLensTools(server, authManager);
  return server;
}
