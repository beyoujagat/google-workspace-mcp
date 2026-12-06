import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import {
  loadCredentialsJson,
  saveTokens,
  loadTokens,
  loadEnvOAuthConfig,
  AuthManager,
  REQUIRED_SCOPES,
} from "../src/auth.js";

describe("Auth Subsystem", () => {
  let tempDir: string;
  let mockCredsPath: string;
  let mockTokenPath: string;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "mcp-auth-test-"));
    mockCredsPath = path.join(tempDir, "credentials.json");
    mockTokenPath = path.join(tempDir, "token.json");
  });

  afterEach(async () => {
    try {
      await fs.rm(tempDir, { recursive: true, force: true });
    } catch {
      // Ignore cleanup error
    }
    vi.restoreAllMocks();
  });

  it("should have required minimal scopes", () => {
    expect(REQUIRED_SCOPES).toContain("https://www.googleapis.com/auth/gmail.send");
    expect(REQUIRED_SCOPES).toContain("https://www.googleapis.com/auth/documents");
    expect(REQUIRED_SCOPES).toContain("https://www.googleapis.com/auth/gmail.compose");
    expect(REQUIRED_SCOPES).toContain("https://www.googleapis.com/auth/drive");
    expect(REQUIRED_SCOPES.length).toBe(4);
  });

  describe("loadCredentialsJson", () => {
    it("should parse installed desktop client credentials JSON", async () => {
      const mockInstalled = {
        installed: {
          client_id: "test-client-id.apps.googleusercontent.com",
          client_secret: "test-client-secret",
          redirect_uris: ["http://localhost:3000/oauth2callback"],
        },
      };

      await fs.writeFile(mockCredsPath, JSON.stringify(mockInstalled), "utf-8");

      const result = await loadCredentialsJson(mockCredsPath);
      expect(result.clientId).toBe("test-client-id.apps.googleusercontent.com");
      expect(result.clientSecret).toBe("test-client-secret");
      expect(result.redirectUris).toEqual(["http://localhost:3000/oauth2callback"]);
    });

    it("should throw informative error when credentials file does not exist", async () => {
      await expect(
        loadCredentialsJson(path.join(tempDir, "non-existent.json"))
      ).rejects.toThrowError(/credentials file not found/);
    });

    it("should throw error if client_id or client_secret is missing", async () => {
      const invalid = { installed: { redirect_uris: [] } };
      await fs.writeFile(mockCredsPath, JSON.stringify(invalid), "utf-8");

      await expect(loadCredentialsJson(mockCredsPath)).rejects.toThrowError(
        /Missing "client_id" or "client_secret"/
      );
    });
  });

  describe("saveTokens and loadTokens", () => {
    it("should save and load tokens correctly", async () => {
      const mockTokens = {
        access_token: "mock-access-token",
        refresh_token: "mock-refresh-token",
        scope: REQUIRED_SCOPES.join(" "),
        token_type: "Bearer",
        expiry_date: Date.now() + 3600000,
      };

      await saveTokens(mockTokenPath, mockTokens);
      const loaded = await loadTokens(mockTokenPath);

      expect(loaded.access_token).toBe("mock-access-token");
      expect(loaded.refresh_token).toBe("mock-refresh-token");
      expect(loaded.expiry_date).toBe(mockTokens.expiry_date);
    });

    it("should throw informative error if tokens file does not exist", async () => {
      await expect(
        loadTokens(path.join(tempDir, "non-existent-token.json"))
      ).rejects.toThrowError(/npm run auth/);
    });
  });

  describe("AuthManager", () => {
    it("should initialize and return authenticated client when tokens are valid", async () => {
      const mockInstalled = {
        installed: {
          client_id: "client-id",
          client_secret: "client-secret",
          redirect_uris: ["http://localhost:3000/oauth2callback"],
        },
      };
      await fs.writeFile(mockCredsPath, JSON.stringify(mockInstalled), "utf-8");

      const mockTokens = {
        access_token: "valid-access-token",
        refresh_token: "valid-refresh-token",
        expiry_date: Date.now() + 3600000, // Valid for 1 hour
      };
      await fs.writeFile(mockTokenPath, JSON.stringify(mockTokens), "utf-8");

      const authManager = new AuthManager(mockCredsPath, mockTokenPath);
      const client = await authManager.getAuthenticatedClient();

      expect(client).toBeDefined();
      expect(client.credentials.access_token).toBe("valid-access-token");
      expect(client.credentials.refresh_token).toBe("valid-refresh-token");
    });

    it("should initialize from discrete environment variables without local disk files", async () => {
      const prevId = process.env.GOOGLE_CLIENT_ID;
      const prevSecret = process.env.GOOGLE_CLIENT_SECRET;
      const prevRefresh = process.env.GOOGLE_REFRESH_TOKEN;

      process.env.GOOGLE_CLIENT_ID = "env-client-id";
      process.env.GOOGLE_CLIENT_SECRET = "env-client-secret";
      process.env.GOOGLE_REFRESH_TOKEN = "env-refresh-token";

      try {
        const envConfig = loadEnvOAuthConfig();
        expect(envConfig).not.toBeNull();
        expect(envConfig?.clientId).toBe("env-client-id");

        const authManager = new AuthManager();
        const client = await authManager.getAuthenticatedClient();
        expect(client.credentials.refresh_token).toBe("env-refresh-token");
      } finally {
        if (prevId === undefined) delete process.env.GOOGLE_CLIENT_ID;
        else process.env.GOOGLE_CLIENT_ID = prevId;
        if (prevSecret === undefined) delete process.env.GOOGLE_CLIENT_SECRET;
        else process.env.GOOGLE_CLIENT_SECRET = prevSecret;
        if (prevRefresh === undefined) delete process.env.GOOGLE_REFRESH_TOKEN;
        else process.env.GOOGLE_REFRESH_TOKEN = prevRefresh;
      }
    });

    it("should initialize from JSON environment variables when set", async () => {
      const prevCreds = process.env.GOOGLE_OAUTH_CREDENTIALS_JSON;
      const prevToken = process.env.GOOGLE_OAUTH_TOKEN_JSON;

      process.env.GOOGLE_OAUTH_CREDENTIALS_JSON = JSON.stringify({
        installed: {
          client_id: "json-client-id",
          client_secret: "json-client-secret",
          redirect_uris: ["http://localhost:3000/oauth2callback"],
        },
      });
      process.env.GOOGLE_OAUTH_TOKEN_JSON = JSON.stringify({
        refresh_token: "json-refresh-token",
        scope: REQUIRED_SCOPES.join(" "),
      });

      try {
        const authManager = new AuthManager();
        const client = await authManager.getAuthenticatedClient();
        expect(client.credentials.refresh_token).toBe("json-refresh-token");
        expect(client.credentials.scope).toBe(REQUIRED_SCOPES.join(" "));
      } finally {
        if (prevCreds === undefined) delete process.env.GOOGLE_OAUTH_CREDENTIALS_JSON;
        else process.env.GOOGLE_OAUTH_CREDENTIALS_JSON = prevCreds;
        if (prevToken === undefined) delete process.env.GOOGLE_OAUTH_TOKEN_JSON;
        else process.env.GOOGLE_OAUTH_TOKEN_JSON = prevToken;
      }
    });
  });
});

