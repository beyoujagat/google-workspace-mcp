import { google } from "googleapis";
import type { OAuth2Client } from "google-auth-library";
import {
  type SendEmailInput,
  type GmailSuccessResponse,
  type StandardErrorResponse,
  assertNoHeaderInjection,
  formatErrorResponse,
} from "./validation.js";

/**
 * Builds an RFC 2822 compliant UTF-8 MIME message and encodes it in URL-safe base64
 * for the Gmail API raw payload field.
 */
export function buildMimeMessage(params: {
  to: string;
  subject: string;
  body: string;
}): string {
  assertNoHeaderInjection(params.to, "to");
  assertNoHeaderInjection(params.subject, "subject");

  // RFC 2047 Base64 encode for UTF-8 subject line
  const encodedSubject = `=?UTF-8?B?${Buffer.from(params.subject, "utf-8").toString("base64")}?=`;
  const encodedBody = Buffer.from(params.body, "utf-8").toString("base64");

  const mimeLines = [
    `To: ${params.to}`,
    `Subject: ${encodedSubject}`,
    `MIME-Version: 1.0`,
    `Content-Type: text/plain; charset=utf-8`,
    `Content-Transfer-Encoding: base64`,
    "",
    encodedBody,
  ];

  const rawMime = mimeLines.join("\r\n");

  // Base64url encode for Gmail API (RFC 4648 §5)
  return Buffer.from(rawMime, "utf-8")
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

/**
 * Sends a plain-text email using the Gmail API with the authenticated user's account.
 */
export async function sendEmail(
  input: SendEmailInput,
  authClient: OAuth2Client
): Promise<GmailSuccessResponse | StandardErrorResponse> {
  try {
    const raw = buildMimeMessage({
      to: input.to,
      subject: input.subject,
      body: input.body,
    });

    const gmail = google.gmail({ version: "v1", auth: authClient });

    const response = await gmail.users.messages.send({
      userId: "me",
      requestBody: {
        raw,
      },
    });

    const messageId = response.data.id;
    const threadId = response.data.threadId || undefined;

    if (!messageId) {
      return formatErrorResponse(
        "GMAIL_SEND_UNKNOWN_STATE",
        "The Gmail API responded without a message ID. Could not confirm email delivery."
      );
    }

    return {
      success: true,
      message: "Email sent successfully",
      messageId,
      threadId,
    };
  } catch (error: any) {
    const status = error.status || error.code;
    const errorMessage = error.message || "Unknown error";

    if (status === 401 || status === 403) {
      return formatErrorResponse(
        "GMAIL_PERMISSION_DENIED",
        `The authenticated Google account is not allowed to send this message: ${errorMessage}. Reconnect with "npm run auth" or check account permissions.`
      );
    }

    if (status === 429) {
      return formatErrorResponse(
        "GMAIL_RATE_LIMIT",
        `Gmail sending quota or rate limit exceeded: ${errorMessage}. Please wait before retrying.`
      );
    }

    return formatErrorResponse(
      "GMAIL_SEND_FAILED",
      `Failed to send email through Gmail: ${errorMessage}`
    );
  }
}

