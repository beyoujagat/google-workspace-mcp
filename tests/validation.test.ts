import { describe, it, expect } from "vitest";
import {
  sendEmailSchema,
  appendDocSchema,
  extractDocumentId,
  assertNoHeaderInjection,
  formatAppendContent,
  formatErrorResponse,
} from "../src/validation.js";

describe("Validation Subsystem", () => {
  describe("assertNoHeaderInjection", () => {
    it("should allow clean strings", () => {
      expect(() =>
        assertNoHeaderInjection("Project Status Update", "subject")
      ).not.toThrow();
    });

    it("should throw on \\n (LF)", () => {
      expect(() =>
        assertNoHeaderInjection("Line1\nLine2", "subject")
      ).toThrowError(/header injection detected/);
    });

    it("should throw on \\r (CR)", () => {
      expect(() =>
        assertNoHeaderInjection("Line1\rLine2", "subject")
      ).toThrowError(/header injection detected/);
    });

    it("should throw on \\r\\n (CRLF)", () => {
      expect(() =>
        assertNoHeaderInjection("victim@example.com\r\nBcc: evil@example.com", "to")
      ).toThrowError(/header injection detected/);
    });
  });

  describe("extractDocumentId", () => {
    const validId = "1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms";

    it("should extract ID from standard Google Docs edit URL", () => {
      const url = `https://docs.google.com/document/d/${validId}/edit`;
      expect(extractDocumentId(url)).toBe(validId);
    });

    it("should extract ID from URL with query parameters and hash", () => {
      const url = `https://docs.google.com/document/d/${validId}/edit?usp=sharing#heading=h.123`;
      expect(extractDocumentId(url)).toBe(validId);
    });

    it("should accept a raw valid document ID", () => {
      expect(extractDocumentId(validId)).toBe(validId);
    });

    it("should reject invalid/malformed URLs or short strings", () => {
      expect(() => extractDocumentId("https://example.com/not-docs")).toThrowError(
        /Invalid document identifier/
      );
      expect(() => extractDocumentId("short-id")).toThrowError(
        /Invalid document identifier/
      );
      expect(() => extractDocumentId("   ")).toThrowError(
        /Document identifier cannot be empty/
      );
    });
  });

  describe("sendEmailSchema", () => {
    it("should validate clean, valid email inputs", () => {
      const input = {
        to: "alex@example.com",
        subject: "Project update",
        body: "Milestone 1 is complete.",
      };
      const result = sendEmailSchema.parse(input);
      expect(result.to).toBe("alex@example.com");
      expect(result.subject).toBe("Project update");
      expect(result.body).toBe("Milestone 1 is complete.");
    });

    it("should reject invalid email format", () => {
      const input = {
        to: "not-an-email",
        subject: "Project update",
        body: "Hello",
      };
      expect(() => sendEmailSchema.parse(input)).toThrow();
    });

    it("should reject header injection in 'to' or 'subject'", () => {
      expect(() =>
        sendEmailSchema.parse({
          to: "alex@example.com\nBcc: spy@example.com",
          subject: "Clean",
          body: "Hello",
        })
      ).toThrow();

      expect(() =>
        sendEmailSchema.parse({
          to: "alex@example.com",
          subject: "Title\r\nInjected-Header: value",
          body: "Hello",
        })
      ).toThrow();
    });

    it("should reject empty body or empty subject", () => {
      expect(() =>
        sendEmailSchema.parse({
          to: "alex@example.com",
          subject: "",
          body: "Hello",
        })
      ).toThrow();

      expect(() =>
        sendEmailSchema.parse({
          to: "alex@example.com",
          subject: "Hello",
          body: "",
        })
      ).toThrow();
    });
  });

  describe("appendDocSchema", () => {
    const validId = "1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms";

    it("should parse and transform document URL into doc ID", () => {
      const input = {
        documentId: `https://docs.google.com/document/d/${validId}/edit`,
        content: "New notes",
      };
      const result = appendDocSchema.parse(input);
      expect(result.documentId).toBe(validId);
      expect(result.content).toBe("New notes");
    });

    it("should accept raw doc ID", () => {
      const input = {
        documentId: validId,
        content: "New notes",
      };
      const result = appendDocSchema.parse(input);
      expect(result.documentId).toBe(validId);
    });

    it("should reject empty content", () => {
      const input = {
        documentId: validId,
        content: "",
      };
      expect(() => appendDocSchema.parse(input)).toThrow();
    });
  });

  describe("formatAppendContent", () => {
    it("should prepend newline if content does not start with one", () => {
      expect(formatAppendContent("Weekly update")).toBe("\nWeekly update");
    });

    it("should preserve leading newline if already present", () => {
      expect(formatAppendContent("\nWeekly update")).toBe("\nWeekly update");
    });
  });

  describe("formatErrorResponse", () => {
    it("should return formatted error object", () => {
      const res = formatErrorResponse("TEST_ERR", "Something went wrong");
      expect(res).toEqual({
        success: false,
        error: "TEST_ERR",
        message: "Something went wrong",
      });
    });
  });
});

