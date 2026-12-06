import { describe, it, expect, vi, beforeEach } from "vitest";
import { appendToGoogleDoc, getDocumentUrl } from "../src/docs.js";
import type { OAuth2Client } from "google-auth-library";

const mockBatchUpdate = vi.fn();

vi.mock("googleapis", () => {
  return {
    google: {
      docs: () => ({
        documents: {
          batchUpdate: mockBatchUpdate,
        },
      }),
    },
  };
});

describe("Google Docs Subsystem", () => {
  const mockAuthClient = {} as OAuth2Client;
  const validDocId = "1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms";

  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("getDocumentUrl", () => {
    it("should generate correct edit URL for a document ID", () => {
      expect(getDocumentUrl(validDocId)).toBe(
        `https://docs.google.com/document/d/${validDocId}/edit`
      );
    });
  });

  describe("appendToGoogleDoc", () => {
    it("should successfully append text with prepended newline to an existing Google Doc", async () => {
      mockBatchUpdate.mockResolvedValueOnce({ data: {} });

      const result = await appendToGoogleDoc(
        {
          documentId: validDocId,
          content: "### Milestone Update\nDelivered ahead of schedule.",
        },
        mockAuthClient
      );

      expect(mockBatchUpdate).toHaveBeenCalledTimes(1);
      expect(mockBatchUpdate).toHaveBeenCalledWith({
        documentId: validDocId,
        requestBody: {
          requests: [
            {
              insertText: {
                endOfSegmentLocation: {},
                text: "\n### Milestone Update\nDelivered ahead of schedule.",
              },
            },
          ],
        },
      });

      expect(result).toEqual({
        success: true,
        message: "Content appended successfully",
        documentId: validDocId,
        documentUrl: `https://docs.google.com/document/d/${validDocId}/edit`,
      });
    });

    it("should extract documentId safely when a full Google Docs URL is supplied", async () => {
      mockBatchUpdate.mockResolvedValueOnce({ data: {} });

      const fullUrl = `https://docs.google.com/document/d/${validDocId}/edit?usp=sharing`;
      const result = await appendToGoogleDoc(
        {
          documentId: fullUrl,
          content: "\nAlready has leading newline.",
        },
        mockAuthClient
      );

      expect(mockBatchUpdate).toHaveBeenCalledWith({
        documentId: validDocId,
        requestBody: {
          requests: [
            {
              insertText: {
                endOfSegmentLocation: {},
                text: "\nAlready has leading newline.",
              },
            },
          ],
        },
      });

      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.documentId).toBe(validDocId);
      }
    });

    it("should return DOCS_NOT_FOUND on 404 response", async () => {
      const error: any = new Error("Document not found");
      error.status = 404;
      mockBatchUpdate.mockRejectedValueOnce(error);

      const result = await appendToGoogleDoc(
        {
          documentId: validDocId,
          content: "New note",
        },
        mockAuthClient
      );

      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error).toBe("DOCS_NOT_FOUND");
        expect(result.message).toContain(validDocId);
      }
    });

    it("should return DOCS_PERMISSION_DENIED on 403 response", async () => {
      const error: any = new Error("Caller does not have permission");
      error.status = 403;
      mockBatchUpdate.mockRejectedValueOnce(error);

      const result = await appendToGoogleDoc(
        {
          documentId: validDocId,
          content: "New note",
        },
        mockAuthClient
      );

      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error).toBe("DOCS_PERMISSION_DENIED");
        expect(result.message).toContain("edit access");
      }
    });

    it("should return DOCS_AUTH_EXPIRED on 401 response", async () => {
      const error: any = new Error("Invalid Credentials");
      error.status = 401;
      mockBatchUpdate.mockRejectedValueOnce(error);

      const result = await appendToGoogleDoc(
        {
          documentId: validDocId,
          content: "New note",
        },
        mockAuthClient
      );

      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error).toBe("DOCS_AUTH_EXPIRED");
        expect(result.message).toContain("npm run auth");
      }
    });

    it("should return VALIDATION_ERROR on malformed document identifier", async () => {
      const result = await appendToGoogleDoc(
        {
          documentId: "not-a-valid-doc-id",
          content: "Some text",
        },
        mockAuthClient
      );

      expect(mockBatchUpdate).not.toHaveBeenCalled();
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error).toBe("VALIDATION_ERROR");
      }
    });
  });
});

