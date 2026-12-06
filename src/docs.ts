import { google } from "googleapis";
import type { OAuth2Client } from "google-auth-library";
import {
  type AppendDocInput,
  type DocsSuccessResponse,
  type StandardErrorResponse,
  extractDocumentId,
  formatAppendContent,
  formatErrorResponse,
} from "./validation.js";

/**
 * Generates the standard web edit URL for a Google Doc ID.
 */
export function getDocumentUrl(documentId: string): string {
  return `https://docs.google.com/document/d/${documentId}/edit`;
}

/**
 * Appends plain text to the end of an existing Google Doc using the Docs batchUpdate API.
 */
export async function appendToGoogleDoc(
  input: AppendDocInput,
  authClient: OAuth2Client
): Promise<DocsSuccessResponse | StandardErrorResponse> {
  let documentId: string;

  try {
    documentId = extractDocumentId(input.documentId);
  } catch (err) {
    return formatErrorResponse(
      "VALIDATION_ERROR",
      (err as Error).message || "Invalid document identifier."
    );
  }

  const formattedContent = formatAppendContent(input.content);
  const documentUrl = getDocumentUrl(documentId);

  try {
    const docs = google.docs({ version: "v1", auth: authClient });

    await docs.documents.batchUpdate({
      documentId,
      requestBody: {
        requests: [
          {
            insertText: {
              endOfSegmentLocation: {},
              text: formattedContent,
            },
          },
        ],
      },
    });

    return {
      success: true,
      message: "Content appended successfully",
      documentId,
      documentUrl,
    };
  } catch (error: any) {
    const status = error.status || error.code;
    const errorMessage = error.message || "Unknown error";

    if (status === 404) {
      return formatErrorResponse(
        "DOCS_NOT_FOUND",
        `Google Doc not found (ID: ${documentId}). Verify that the document exists and the ID or URL is correct.`
      );
    }

    if (status === 403) {
      return formatErrorResponse(
        "DOCS_PERMISSION_DENIED",
        `Permission denied for document (ID: ${documentId}). The authenticated Google account must have edit access to this document.`
      );
    }

    if (status === 401) {
      return formatErrorResponse(
        "DOCS_AUTH_EXPIRED",
        `Authentication expired or invalid. Please re-authenticate by running "npm run auth".`
      );
    }

    return formatErrorResponse(
      "DOCS_APPEND_FAILED",
      `Failed to append content to Google Doc: ${errorMessage}`
    );
  }
}

