import { describe, it, expect, vi, beforeEach } from "vitest";
import { buildMimeMessage, sendEmail } from "../src/gmail.js";
import type { OAuth2Client } from "google-auth-library";

// Mock googleapis
const mockSend = vi.fn();

vi.mock("googleapis", () => {
  return {
    google: {
      gmail: () => ({
        users: {
          messages: {
            send: mockSend,
          },
        },
      }),
    },
  };
});

describe("Gmail Subsystem", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("buildMimeMessage", () => {
    it("should assemble a valid base64url encoded MIME message", () => {
      const raw = buildMimeMessage({
        to: "alex@example.com",
        subject: "Project Update",
        body: "First milestone complete.",
      });

      expect(typeof raw).toBe("string");
      expect(raw.length).toBeGreaterThan(0);
      // Base64url characters only
      expect(raw).toMatch(/^[A-Za-z0-9_-]+$/);

      // Decode base64url to verify structure
      const base64 = raw.replace(/-/g, "+").replace(/_/g, "/");
      const decoded = Buffer.from(base64, "base64").toString("utf-8");

      expect(decoded).toContain("To: alex@example.com");
      expect(decoded).toContain("Subject: =?UTF-8?B?");
      expect(decoded).toContain("Content-Type: text/plain; charset=utf-8");
      expect(decoded).toContain("Content-Transfer-Encoding: base64");
    });

    it("should correctly encode UTF-8 / non-ASCII characters in subject and body", () => {
      const raw = buildMimeMessage({
        to: "alex@example.com",
        subject: "🚀 Milestone 1 Complete! Café & Über",
        body: "Unicode body with emojis 🎉 and accents: é, è, ü",
      });

      const base64 = raw.replace(/-/g, "+").replace(/_/g, "/");
      const decoded = Buffer.from(base64, "base64").toString("utf-8");

      // Verify the subject was base64 encoded per RFC 2047
      const subjectMatch = decoded.match(/Subject: =\?UTF-8\?B\?([^\?]+)\?=/);
      expect(subjectMatch).not.toBeNull();
      const decodedSubject = Buffer.from(subjectMatch![1], "base64").toString("utf-8");
      expect(decodedSubject).toBe("🚀 Milestone 1 Complete! Café & Über");

      // Verify body can be decoded back
      const lines = decoded.split("\r\n");
      const bodyBase64 = lines[lines.length - 1];
      const decodedBody = Buffer.from(bodyBase64, "base64").toString("utf-8");
      expect(decodedBody).toBe("Unicode body with emojis 🎉 and accents: é, è, ü");
    });

    it("should throw error when header injection is attempted in 'to' or 'subject'", () => {
      expect(() =>
        buildMimeMessage({
          to: "alex@example.com\r\nBcc: evil@example.com",
          subject: "Test",
          body: "Body",
        })
      ).toThrowError(/header injection detected/);

      expect(() =>
        buildMimeMessage({
          to: "alex@example.com",
          subject: "Test\nInjected: Header",
          body: "Body",
        })
      ).toThrowError(/header injection detected/);
    });
  });

  describe("sendEmail", () => {
    const mockAuthClient = {} as OAuth2Client;

    it("should successfully send email and return structured response", async () => {
      mockSend.mockResolvedValueOnce({
        data: {
          id: "msg_12345",
          threadId: "th_67890",
        },
      });

      const result = await sendEmail(
        {
          to: "alex@example.com",
          subject: "Update",
          body: "All done.",
        },
        mockAuthClient
      );

      expect(mockSend).toHaveBeenCalledTimes(1);
      expect(result).toEqual({
        success: true,
        message: "Email sent successfully",
        messageId: "msg_12345",
        threadId: "th_67890",
      });
    });

    it("should return GMAIL_PERMISSION_DENIED on 403 or 401 errors", async () => {
      const error: any = new Error("Insufficient Permission");
      error.status = 403;
      mockSend.mockRejectedValueOnce(error);

      const result = await sendEmail(
        {
          to: "alex@example.com",
          subject: "Update",
          body: "All done.",
        },
        mockAuthClient
      );

      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error).toBe("GMAIL_PERMISSION_DENIED");
        expect(result.message).toContain("npm run auth");
      }
    });

    it("should return GMAIL_RATE_LIMIT on 429 quota error", async () => {
      const error: any = new Error("User-rate limit exceeded");
      error.status = 429;
      mockSend.mockRejectedValueOnce(error);

      const result = await sendEmail(
        {
          to: "alex@example.com",
          subject: "Update",
          body: "All done.",
        },
        mockAuthClient
      );

      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error).toBe("GMAIL_RATE_LIMIT");
      }
    });

    it("should return GMAIL_SEND_UNKNOWN_STATE if API returns no messageId", async () => {
      mockSend.mockResolvedValueOnce({
        data: {},
      });

      const result = await sendEmail(
        {
          to: "alex@example.com",
          subject: "Update",
          body: "All done.",
        },
        mockAuthClient
      );

      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error).toBe("GMAIL_SEND_UNKNOWN_STATE");
      }
    });
  });
});

