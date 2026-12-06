import http from "node:http";
import url from "node:url";
import { google } from "googleapis";
import open from "open";
import {
  getAuthPaths,
  loadCredentialsJson,
  saveTokens,
  REQUIRED_SCOPES,
} from "../src/auth.js";

const PORT = 3000;
const REDIRECT_URI = `http://localhost:${PORT}/oauth2callback`;

async function main() {
  console.log("=================================================");
  console.log(" Google Workspace MCP Server - One-Time Auth Setup");
  console.log("=================================================\n");

  const { credentialsPath, tokenPath } = getAuthPaths();

  console.log(`Using OAuth credentials from: ${credentialsPath}`);
  console.log(`Tokens will be saved to:      ${tokenPath}\n`);

  let clientId: string;
  let clientSecret: string;
  let redirectUri: string;

  try {
    const creds = await loadCredentialsJson(credentialsPath);
    clientId = creds.clientId;
    clientSecret = creds.clientSecret;

    // Support both http://localhost and http://localhost:<port>/oauth2callback
    if (creds.redirectUris && creds.redirectUris.some((u) => u.includes("/oauth2callback"))) {
      redirectUri = `http://localhost:${PORT}/oauth2callback`;
    } else {
      redirectUri = `http://localhost:${PORT}`;
    }
  } catch (err) {
    console.error("\n❌ Credentials error:", (err as Error).message);
    console.error("\nTo resolve this:");
    console.error("1. Go to Google Cloud Console (https://console.cloud.google.com).");
    console.error("2. Enable Gmail API and Google Docs API.");
    console.error("3. Configure OAuth Consent Screen (add your Google account as a test user if in Testing status).");
    console.error("4. Create an OAuth 2.0 Client ID (Application type: Desktop app).");
    console.error("5. Download the client JSON and save it as:");
    console.error(`   ${credentialsPath}\n`);
    process.exit(1);
  }

  const oauth2Client = new google.auth.OAuth2(clientId, clientSecret, redirectUri);

  const authUrl = oauth2Client.generateAuthUrl({
    access_type: "offline",
    prompt: "consent",
    scope: REQUIRED_SCOPES,
  });

  const server = http.createServer(async (req, res) => {
    try {
      const parsedUrl = url.parse(req.url || "", true);

      // Ignore browser favicon requests
      if (parsedUrl.pathname === "/favicon.ico") {
        res.writeHead(204);
        res.end();
        return;
      }

      const code = parsedUrl.query.code as string;
      const error = parsedUrl.query.error as string;

      if (error) {
        res.writeHead(400, { "Content-Type": "text/html; charset=utf-8" });
        res.end(`
          <html>
            <body style="font-family: sans-serif; text-align: center; padding: 50px;">
              <h1 style="color: #d93025;">Authorization Failed</h1>
              <p>Google returned an error: <strong>${error}</strong></p>
              <p>You can close this tab and check your terminal.</p>
            </body>
          </html>
        `);
        console.error(`\n❌ Authorization was rejected or failed with: ${error}`);
        server.close();
        process.exit(1);
        return;
      }

      if (code) {
        // Exchange authorization code for tokens
        const { tokens } = await oauth2Client.getToken({
          code,
          redirect_uri: redirectUri,
        });
        await saveTokens(tokenPath, tokens);

        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end(`
          <html>
            <body style="font-family: sans-serif; text-align: center; padding: 50px; background-color: #f8f9fa;">
              <h1 style="color: #1e8e3e;">✓ Authorization Successful!</h1>
              <p style="font-size: 1.1em; color: #3c4043;">
                Your Google Workspace MCP Server is now authenticated.
              </p>
              <p style="color: #5f6368;">You may close this browser window and return to your terminal.</p>
            </body>
          </html>
        `);

        console.log("\n=================================================");
        console.log("✓ Success! OAuth tokens have been saved securely to:");
        console.log(`  ${tokenPath}`);
        console.log("=================================================\n");
        console.log("Next steps:");
        console.log("1. Run 'npm run build' to compile the server.");
        console.log("2. Register the server in Cursor, Antigravity, or Claude using its absolute path.\n");

        server.close();
        process.exit(0);
        return;
      }

      res.writeHead(404, { "Content-Type": "text/plain" });
      res.end("Waiting for Google authorization callback...");
    } catch (err) {
      console.error("\n❌ Error exchanging authorization code:", err);
      res.writeHead(500, { "Content-Type": "text/plain" });
      res.end("Internal Server Error while exchanging authorization code.");
      server.close();
      process.exit(1);
    }
  });

  server.listen(PORT, async () => {
    console.log(`Starting temporary local authorization listener on: ${redirectUri}\n`);
    console.log("Opening your browser to Google authorization screen...");
    console.log("If your browser did not open automatically, visit this URL:\n");
    console.log(authUrl);
    console.log("\nWaiting for authentication...\n");

    try {
      await open(authUrl);
    } catch {
      // Browser auto-open failed (e.g. headless environment); URL already printed above
    }
  });
}

main().catch((err) => {
  console.error("Fatal error during authorization setup:", err);
  process.exit(1);
});

