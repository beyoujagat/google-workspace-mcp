# Google Workspace MCP Server (`google-workspace-mcp`)

A local Model Context Protocol (MCP) server that connects your AI assistant (**Cursor**, **Google Antigravity**, **Claude Code**, or **Claude Desktop**) to your Google account. It exposes exactly two tools:

1. `send_email`: Send plain-text emails via the **Gmail API**.
2. `append_to_google_doc`: Append plain text to an existing Google Doc via the **Google Docs API** without overwriting existing content.

---

## 1. Prerequisites

- **Node.js**: Version 20.0.0 or higher (`node -v`)
- **npm**: Version 10 or higher (`npm -v`)
- A **Google Cloud Platform** account (free tier is sufficient)

---

## 2. Google Cloud Setup

Follow these steps in the [Google Cloud Console](https://console.cloud.google.com/):

### Step 1: Create a Project
1. Log in to [Google Cloud Console](https://console.cloud.google.com/).
2. Click the project dropdown in the top bar and select **New Project**.
3. Name your project (e.g. `workspace-mcp`) and click **Create**.

### Step 2: Enable Google APIs
1. Navigate to **APIs & Services** &rarr; **Library**.
2. Search for and enable:
   - **Gmail API**
   - **Google Docs API**

### Step 3: Configure OAuth Consent Screen
1. Navigate to **APIs & Services** &rarr; **OAuth consent screen** (or **Google Auth Platform**).
2. Choose **External** user type (or **Internal** if using a Google Workspace organization).
3. Fill in the required app info (App name: `Google Workspace MCP`, support email).
4. In the **Scopes** section, add:
   - `https://www.googleapis.com/auth/gmail.send`
   - `https://www.googleapis.com/auth/documents`
5. In the **Test users** section, add your own Google email address (required while the app is in Testing mode).
6. Save and finish.

### Step 4: Create OAuth 2.0 Client ID
1. Navigate to **APIs & Services** &rarr; **Credentials**.
2. Click **Create Credentials** &rarr; **OAuth client ID**.
3. Set **Application type** to **Desktop app**.
4. Set the name to `Workspace MCP Client`.
5. Click **Create**.
6. Click **Download JSON** on the created credential.

---

## 3. Local Installation & Configuration

### Step 1: Place Credentials
Save the downloaded OAuth client JSON file in the project root as `credentials.json` (or place it in a secure location and reference it in `.env`):

```bash
# Verify credentials.json is in your project directory
ls credentials.json
```

### Step 2: Environment Configuration
Create or update your `.env` file in the project root:

```env
GOOGLE_OAUTH_CREDENTIALS_PATH=credentials.json
GOOGLE_OAUTH_TOKEN_PATH=./token.json
```

*(Both `credentials.json` and `token.json` are strictly excluded from git via `.gitignore`.)*

### Step 3: Install Dependencies
```bash
npm install
```

### Step 4: One-Time Browser Authentication
Run the interactive authorization CLI:

```bash
npm run auth
```

- Your browser will open the Google OAuth consent screen.
- Sign in with the test Google account configured in Step 2.
- Accept the permissions for sending emails and editing documents.
- Upon approval, the server captures the token, saves it securely to `./token.json`, and exits.

### Step 5: Build the Server
```bash
npm run build
```

This compiles the TypeScript code into executable JavaScript in the `dist/` directory.

---

## 4. MCP Client Configurations

All clients connect to the compiled local server via `stdio`.  
Replace `/ABSOLUTE/PATH/TO` with the actual path to your `Custom MCP Server` directory.

### Cursor
Add to your project's `.cursor/mcp.json` or global `~/.cursor/mcp.json`:

```json
{
  "mcpServers": {
    "google-workspace": {
      "command": "node",
      "args": ["/ABSOLUTE/PATH/TO/Custom MCP Server/dist/src/index.js"]
    }
  }
}
```

### Google Antigravity (IDE / CLI)
Add to your workspace `.agents/mcp_config.json` or global `~/.gemini/config/mcp_config.json`:

```json
{
  "mcpServers": {
    "google-workspace": {
      "command": "node",
      "args": ["/ABSOLUTE/PATH/TO/Custom MCP Server/dist/src/index.js"]
    }
  }
}
```

*In the Antigravity IDE: Open **MCP Servers** &rarr; **Manage MCP Servers** &rarr; click **Reload**.*

### Claude Code
Run from your terminal:

```bash
claude mcp add google-workspace -- node "/ABSOLUTE/PATH/TO/Custom MCP Server/dist/src/index.js"
```

Verify with `/mcp` inside Claude Code.

### Claude Desktop
Add under `mcpServers` in your `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "google-workspace": {
      "command": "node",
      "args": ["/ABSOLUTE/PATH/TO/Custom MCP Server/dist/src/index.js"]
    }
  }
}
```

---

## 5. Tools Reference

### `send_email`
Sends one plain-text email from your connected Google account.

**Parameters:**
- `to` *(string, required)*: Destination email address (validated with RFC 5322 regex and checked against header injection).
- `subject` *(string, required)*: Non-empty subject line (UTF-8 encoded).
- `body` *(string, required)*: Plain-text email body (preserves line breaks).

**Example Output:**
```json
{
  "success": true,
  "message": "Email sent successfully",
  "messageId": "18e472a123456789",
  "threadId": "18e472a123456789"
}
```

---

### `append_to_google_doc`
Appends text to the end of an existing Google Doc without deleting or overwriting any existing content.

**Parameters:**
- `documentId` *(string, required)*: Raw Google Doc ID or full `https://docs.google.com/document/d/...` URL.
- `content` *(string, required)*: Plain text content to append.

**Example Output:**
```json
{
  "success": true,
  "message": "Content appended successfully",
  "documentId": "1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms",
  "documentUrl": "https://docs.google.com/document/d/1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms/edit"
}
```

---

## 6. Security & Guardrails

- **Human-in-the-Loop Confirmation:** Write actions permanently change data. Always review and approve the recipient, subject, or target document before execution.
- **Header Injection Shield:** Prevents CRLF (`\r`, `\n`) injection attacks in email recipient and subject headers.
- **Stdout Protocol Discipline:** `stdout` is strictly reserved for MCP JSON-RPC messages. All debug and diagnostics logs are routed to `stderr`.
- **No Ambiguous Retries:** The server never blindly retries timed-out email sends or document appends to prevent sending duplicate emails or appending repeated text blocks.
- **Least-Privilege Scopes:** Only `gmail.send` and `documents` scopes are requested. The server cannot read your inbox or browse your Google Drive.

---

## 7. Testing & Verification

### Run Automated Unit Tests
```bash
npm test
```
Runs 40+ unit tests across validation, authentication, Gmail dispatch, Docs append, and MCP registration with 100% mocked Google APIs.

### Test Interactively with MCP Inspector
```bash
npx @modelcontextprotocol/inspector node dist/src/index.js
```
Open the provided browser URL to inspect tools, review input schemas, and test tool calls.



## ReviewLens extension

The server also supports document create/lookup/read/update and Gmail draft create/lookup/read/update, plus authorization and access checks. See docs/reviewlens.md for setup, permission changes and recovery. The original send and append tools remain available; ReviewLens does not invoke them.
