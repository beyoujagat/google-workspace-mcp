import { AuthManager, getAuthPaths, loadTokens } from "../src/auth.js";
import { google } from "googleapis";

async function verify() {
  console.log("=== Phase 3 Verification Smoke Test ===");

  const { tokenPath, credentialsPath } = getAuthPaths();
  console.log(`Checking token file at: ${tokenPath}`);

  // 1. Verify token.json loads correctly
  const tokens = await loadTokens(tokenPath);
  console.log("✓ token.json loaded successfully.");
  console.log(`  Access token present: ${Boolean(tokens.access_token)}`);
  console.log(`  Refresh token present: ${Boolean(tokens.refresh_token)}`);
  console.log(`  Scope: ${tokens.scope}`);

  // 2. Initialize OAuth2Client via AuthManager
  const authManager = new AuthManager(credentialsPath, tokenPath);
  const authClient = await authManager.getAuthenticatedClient();
  console.log("✓ OAuth2Client initialized and authenticated.");

  // 3. Test API call to identify authenticated user
  const gmail = google.gmail({ version: "v1", auth: authClient });

  try {
    const profile = await gmail.users.getProfile({ userId: "me" });
    console.log(`✓ Successfully reached Gmail API!`);
    console.log(`  Authenticated email: ${profile.data.emailAddress}`);
    console.log(`  Total messages in mailbox: ${profile.data.messagesTotal}`);
    return;
  } catch (err: any) {
    // If getProfile requires metadata/readonly scope, try tokeninfo to read the authorized identity
    console.log(`Note on getProfile: ${err.message}`);
    try {
      const tokenInfo = await authClient.getTokenInfo(authClient.credentials.access_token || "");
      console.log(`✓ Successfully verified token with Google TokenInfo API!`);
      if (tokenInfo.email) {
        console.log(`  Authenticated email: ${tokenInfo.email}`);
      }
      console.log(`  Token audience (client_id): ${tokenInfo.aud}`);
      console.log(`  Granted scopes: ${tokenInfo.scopes.join(", ")}`);
      console.log(`  Expires in (seconds): ${tokenInfo.expiry_date ? Math.round((tokenInfo.expiry_date - Date.now()) / 1000) : "unknown"}`);
      return;
    } catch (tokenInfoErr: any) {
      console.error("Token verification failed:", tokenInfoErr.message);
      throw err;
    }
  }
}

verify().catch((err) => {
  console.error("❌ Smoke test failed:", err.message);
  process.exit(1);
});

