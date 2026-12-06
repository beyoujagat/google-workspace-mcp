import { z } from "zod";

/**
 * Regex for extracting a Google Docs document ID from a URL.
 * Matches: https://docs.google.com/document/d/<documentId>/...
 */
const GOOGLE_DOC_URL_REGEX = /docs\.google\.com\/document\/d\/([a-zA-Z0-9_-]+)/;

/**
 * Regex for validating a raw Google Docs document ID.
 * Google Docs IDs typically consist of alphanumeric characters, hyphens, and underscores (25+ characters).
 */
const RAW_DOC_ID_REGEX = /^[a-zA-Z0-9_-]{25,}$/;

/**
 * Checks a header string for Carriage Return (\r) or Line Feed (\n) characters
 * to prevent email header injection attacks.
 */
export function assertNoHeaderInjection(value: string, fieldName: string): void {
  if (/[\r\n]/.test(value)) {
    throw new Error(
      `Invalid ${fieldName}: header injection detected. Newlines (\\r or \\n) are not allowed in ${fieldName}.`
    );
  }
}

/**
 * Safely extracts a Google Docs ID from either a full Google Docs URL or a raw ID string.
 */
export function extractDocumentId(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) {
    throw new Error("Document identifier cannot be empty.");
  }

  // Check if it's a full Google Docs URL
  const urlMatch = trimmed.match(GOOGLE_DOC_URL_REGEX);
  if (urlMatch && urlMatch[1]) {
    return urlMatch[1];
  }

  // Check if it's already a raw valid document ID
  if (RAW_DOC_ID_REGEX.test(trimmed)) {
    return trimmed;
  }

  throw new Error(
    `Invalid document identifier: "${input}". Must be a valid Google Docs URL or a 25+ character document ID.`
  );
}

/**
 * Zod schema for send_email tool inputs.
 */
export const sendEmailSchema = z.object({
  to: z
    .string()
    .trim()
    .min(1, "Recipient email ('to') cannot be empty.")
    .email("Recipient ('to') must be a valid email address.")
    .refine((val) => !/[\r\n]/.test(val), {
      message: "Recipient ('to') must not contain newline characters.",
    }),
  subject: z
    .string()
    .trim()
    .min(1, "Subject cannot be empty.")
    .max(998, "Subject cannot exceed 998 characters (RFC 5322).")
    .refine((val) => !/[\r\n]/.test(val), {
      message: "Subject must not contain newline characters.",
    }),
  body: z
    .string()
    .min(1, "Email body cannot be empty."),
});

export type SendEmailInput = z.infer<typeof sendEmailSchema>;

/**
 * Zod schema for append_to_google_doc tool inputs.
 */
export const appendDocSchema = z.object({
  documentId: z
    .string()
    .trim()
    .min(1, "Document identifier cannot be empty.")
    .transform((val) => extractDocumentId(val)),
  content: z
    .string()
    .min(1, "Content to append cannot be empty."),
});

export type AppendDocInput = z.infer<typeof appendDocSchema>;

/**
 * Prepares content for appending to Google Docs by ensuring it starts
 * with a newline if it doesn't already have one, preventing unintended
 * concatenation with the preceding paragraph.
 */
export function formatAppendContent(content: string): string {
  if (!content.startsWith("\n")) {
    return `\n${content}`;
  }
  return content;
}

/**
 * Standard structured error response format.
 */
export interface StandardErrorResponse {
  success: false;
  error: string;
  message: string;
}

/**
 * Standard structured success response format for Gmail send.
 */
export interface GmailSuccessResponse {
  success: true;
  message: string;
  messageId: string;
  threadId?: string;
}

/**
 * Standard structured success response format for Docs append.
 */
export interface DocsSuccessResponse {
  success: true;
  message: string;
  documentId: string;
  documentUrl: string;
}

export function formatErrorResponse(errorCode: string, message: string): StandardErrorResponse {
  return {
    success: false,
    error: errorCode,
    message,
  };
}

