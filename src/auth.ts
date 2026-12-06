import fs from "node:fs/promises";
import fsSync from "node:fs";
import path from "node:path";
import { google } from "googleapis";
import type { OAuth2Client, Credentials } from "google-auth-library";
import dotenv from "dotenv";

dotenv.config();

/**
 * Minimal required scopes for Gmail sending and Google Docs appending.
 */
export const REQUIRED_SCOPES = [
  "https://www.googleapis.com/auth/gmail.send",
  "https://www.googleapis.com/auth/documents",
  "https://www.googleapis.com/auth/gmail.compose",
  "https://www.googleapis.com/auth/drive",
];

export interface GoogleCredentialsJson {
  installed?: {
    client_id: string;
    client_secret: string;
    redirect_uris?: string[];
  };
  web?: {
    client_id: string;
    client_secret: string;
    redirect_uris?: string[];
  };
}

export interface EnvOAuthConfig {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  tokens: Credentials;
}

/**
 * Extracts client credentials from a parsed Google OAuth client JSON object.
 */
function parseCredentialsConfig(parsed: GoogleCredentialsJson, sourceLabel: string): {
  clientId: string;
  clientSecret: string;
  redirectUris: string[];
} {
  const config = parsed.installed || parsed.web;

  if (!config || !config.client_id || !config.client_secret) {
    throw new Error(
      `Invalid Google OAuth credentials format at: ${sourceLabel}. Missing "client_id" or "client_secret".`
    );
  }

  return {
    clientId: config.client_id,
    clientSecret: config.client_secret,
    redirectUris: config.redirect_uris || ["http://localhost:3000/oauth2callback"],
  };
}

/**
 * Reads OAuth client credentials and refresh token from environment variables when configured.
 * Supports either discrete variables (GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REFRESH_TOKEN)
 * or raw JSON variables (GOOGLE_OAUTH_CREDENTIALS_JSON, GOOGLE_OAUTH_TOKEN_JSON).
 */
export function loadEnvOAuthConfig(): EnvOAuthConfig | null {
  const rawCredsJson = process.env.GOOGLE_OAUTH_CREDENTIALS_JSON?.trim();
  const rawTokenJson = process.env.GOOGLE_OAUTH_TOKEN_JSON?.trim();

  if (rawCredsJson && rawTokenJson) {
    const parsedCreds = JSON.parse(rawCredsJson) as GoogleCredentialsJson;
    const { clientId, clientSecret, redirectUris } = parseCredentialsConfig(
      parsedCreds,
      "GOOGLE_OAUTH_CREDENTIALS_JSON"
    );
    const tokens = JSON.parse(rawTokenJson) as Credentials;
    if (!tokens.refresh_token) {
      throw new Error("GOOGLE_OAUTH_TOKEN_JSON is missing refresh_token.");
    }
    const redirectUri =
      redirectUris.find((u) => u.includes("/oauth2callback")) ||
      redirectUris[0] ||
      "http://localhost:3000/oauth2callback";
    return { clientId, clientSecret, redirectUri, tokens };
  }

  const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();
  const refreshToken = process.env.GOOGLE_REFRESH_TOKEN?.trim();

  if (clientId && clientSecret && refreshToken) {
    return {
      clientId,
      clientSecret,
      redirectUri: process.env.GOOGLE_REDIRECT_URI?.trim() || "http://localhost:3000/oauth2callback",
      tokens: {
        refresh_token: refreshToken,
        scope: process.env.GOOGLE_OAUTH_SCOPES?.trim() || undefined,
      },
    };
  }

  return null;
}

/**
 * Returns resolved paths for OAuth credentials and saved tokens.
 */
export function getAuthPaths(): { credentialsPath: string; tokenPath: string } {
  const defaultCredentialsPath = path.resolve(process.cwd(), "secrets", "credentials.json");
  const defaultTokenPath = path.resolve(process.cwd(), "secrets", "token.json");

  const credentialsPath = path.resolve(
    process.env.GOOGLE_OAUTH_CREDENTIALS_PATH || defaultCredentialsPath
  );
  const tokenPath = path.resolve(
    process.env.GOOGLE_OAUTH_TOKEN_PATH || defaultTokenPath
  );

  return { credentialsPath, tokenPath };
}

/**
 * Reads and parses the downloaded Google Cloud OAuth client credentials JSON file.
 */
export async function loadCredentialsJson(filePath: string): Promise<{
  clientId: string;
  clientSecret: string;
  redirectUris: string[];
}> {
  if (!fsSync.existsSync(filePath)) {
    throw new Error(
      `Google OAuth credentials file not found at: ${filePath}.\n` +
      `Please create a Desktop OAuth 2.0 Client in Google Cloud Console, download the JSON credentials, and save it to this path.`
    );
  }

  const content = await fs.readFile(filePath, "utf-8");
  const parsed = JSON.parse(content) as GoogleCredentialsJson;
  return parseCredentialsConfig(parsed, filePath);
}

/**
 * Saves tokens to disk, ensuring parent directory exists and permissions are secure.
 */
export async function saveTokens(tokenPath: string, tokens: Credentials): Promise<void> {
  const dir = path.dirname(tokenPath);
  if (!fsSync.existsSync(dir)) {
    await fs.mkdir(dir, { recursive: true });
  }

  await fs.writeFile(tokenPath, JSON.stringify(tokens, null, 2), "utf-8");

  // Attempt to set restrictive file permissions (read/write for owner only on POSIX)
  try {
    if (process.platform !== "win32") {
      await fs.chmod(tokenPath, 0o600);
    }
  } catch {
    // Ignore chmod failure on filesystems that don't support it
  }
}

/**
 * Reads saved tokens from disk.
 */
export async function loadTokens(tokenPath: string): Promise<Credentials> {
  if (!fsSync.existsSync(tokenPath)) {
    throw new Error(
      `Saved Google OAuth token file not found at: ${tokenPath}.\n` +
      `Please run "npm run auth" in your terminal to authenticate your Google account.`
    );
  }

  const content = await fs.readFile(tokenPath, "utf-8");
  return JSON.parse(content) as Credentials;
}

/**
 * Authentication Manager for Google Workspace APIs.
 */
export class AuthManager {
  private oauth2Client: OAuth2Client | null = null;
  private readonly credentialsPath: string;
  private readonly tokenPath: string;
  private readonly useCustomPaths: boolean;

  constructor(customCredentialsPath?: string, customTokenPath?: string) {
    const paths = getAuthPaths();
    this.useCustomPaths = Boolean(customCredentialsPath || customTokenPath);
    this.credentialsPath = customCredentialsPath || paths.credentialsPath;
    this.tokenPath = customTokenPath || paths.tokenPath;
  }

  /**
   * Initializes or returns the authenticated OAuth2Client, refreshing tokens automatically if expired.
   */
  async getAuthenticatedClient(): Promise<OAuth2Client> {
    if (this.oauth2Client) {
      return this.oauth2Client;
    }

    const envConfig = this.useCustomPaths ? null : loadEnvOAuthConfig();

    let clientId: string;
    let clientSecret: string;
    let redirectUri: string;
    let tokens: Credentials;

    if (envConfig) {
      ({ clientId, clientSecret, redirectUri, tokens } = envConfig);
    } else {
      const creds = await loadCredentialsJson(this.credentialsPath);
      clientId = creds.clientId;
      clientSecret = creds.clientSecret;
      redirectUri = creds.redirectUris.some((u) => u.includes("/oauth2callback"))
        ? "http://localhost:3000/oauth2callback"
        : "http://localhost:3000";
      tokens = await loadTokens(this.tokenPath);
    }

    const client = new google.auth.OAuth2(clientId, clientSecret, redirectUri);
    client.setCredentials(tokens);

    // Setup listener to persist refreshed tokens in file-based mode
    client.on("tokens", async (refreshedTokens) => {
      if (envConfig) {
        process.stderr.write("[google-workspace-mcp] Refreshed OAuth access token in memory.\n");
        return;
      }
      try {
        const mergedTokens = { ...tokens, ...refreshedTokens };
        await saveTokens(this.tokenPath, mergedTokens);
        process.stderr.write("[google-workspace-mcp] Successfully refreshed and persisted OAuth tokens.\n");
      } catch (err) {
        process.stderr.write(`[google-workspace-mcp] Failed to save refreshed tokens: ${(err as Error).message}\n`);
      }
    });

    // Proactively verify token expiration and refresh if needed
    const isExpired = tokens.expiry_date ? tokens.expiry_date <= Date.now() + 60000 : false;
    if (isExpired && tokens.refresh_token) {
      try {
        const { credentials: refreshed } = await client.refreshAccessToken();
        client.setCredentials(refreshed);
        if (!envConfig) {
          await saveTokens(this.tokenPath, { ...tokens, ...refreshed });
        }
      } catch (err) {
        throw new Error(
          `Failed to refresh Google OAuth access token: ${(err as Error).message}.\n` +
          `Your authorization may have expired or been revoked. Please run "npm run auth" to re-authenticate.`
        );
      }
    }

    this.oauth2Client = client;
    return client;
  }
}

