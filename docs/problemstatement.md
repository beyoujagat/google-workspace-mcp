# Problem Statement: Google Workspace MCP Server

- **Project Name:** `google-workspace-mcp`
- **Target Clients:** Cursor, Google Antigravity (IDE/CLI), and Claude (Code/Desktop)
- **Project Type:** Beginner-friendly, local MCP server
- **Status:** Implementation brief / requirements (specification)

---

## 1. Problem

AI coding assistants can generate the content of an email or a document update, but cannot reliably take those actions in a user's Google account without an authorized integration. Copying text into Gmail or Google Docs manually interrupts the workflow.

Build a small, reusable Model Context Protocol (MCP) server that connects a local AI assistant to a user's Google account and exposes exactly two tools:

1. `send_email` — Send a plain-text email through Gmail.
2. `append_to_google_doc` — Append plain text to an existing Google Doc without overwriting its current content.

The same server should work in Cursor, Antigravity, and Claude through a standard local `stdio` MCP connection. It should be straightforward to build, test, understand, and extend.

---

## 2. Goal and Expected Outcome

A user should be able to type natural-language requests such as:

> *"Use `send_email` to email alex@example.com with subject 'Project update' and body 'The first milestone is complete'."*
>
> *"Use `append_to_google_doc` to append '### Weekly update\nCompleted the first milestone.' to this Google Doc: https://docs.google.com/document/d/DOCUMENT_ID/edit"*

After an explicit user approval for the action, the MCP server should perform the requested operation using the authenticated user's Google account, then return a concise success or failure response.

**Definition of Success:**  
Both tools can be discovered and invoked from at least one MCP client, and the documented setup allows the same server to be registered in Cursor, Antigravity, and Claude without changing the server's business logic.

---

## 3. Scope

### In Scope (MVP)
- Node.js + TypeScript MCP server with `stdio` transport.
- Exactly two public MCP tools: `send_email` and `append_to_google_doc`.
- Google OAuth 2.0 login for a single local user.
- Gmail API integration to send plain-text emails.
- Google Docs API integration to append plain text to an existing editable document.
- Input validation, readable error messages, and safe local credential handling.
- Clear setup instructions, example MCP client configurations, and basic tests.
- Return Google-generated identifiers / links upon success.

### Out of Scope (First Version)
- Reading or searching Gmail, listing files, or searching Google Drive.
- Creating new Google Docs.
- Attachments, HTML email, CC/BCC, scheduling, mass emailing, or bulk operations.
- Rich-text formatting, inserting tables/images, or editing arbitrary document positions.
- Multi-user accounts, cloud hosting, HTTP transport, database storage, or a web dashboard.
- Third-party MCP services or unofficial browser-automation approaches.

---

## 4. Users and Use Cases

**Primary User:** A developer using Cursor, Antigravity, or Claude on a personal development machine.

| Use Case | User Input | Expected Outcome |
| :--- | :--- | :--- |
| **Send a message** | Recipient email, subject, body | One email is sent from the connected Gmail account. |
| **Add a meeting note** | Existing Google Doc URL/ID, text | New text appears at the end of the specified document while existing content remains intact. |
| **Handle an error** | Bad email, missing document permissions, expired authorization | No false success message; actionable error returned. |

---

## 5. Functional Requirements

### FR-1: Gmail Sending Tool

- **MCP Tool Name:** `send_email`
- **Description:** Send one plain-text email from the Google account that the user has explicitly authorized.

#### Input Schema
```json
{
  "to": "alex@example.com",
  "subject": "Project update",
  "body": "Hi Alex, the first milestone is complete."
}
```

| Field | Type | Required | Validation |
| :--- | :--- | :--- | :--- |
| `to` | `string` | Yes | One valid email address; no newlines or header injection. |
| `subject` | `string` | Yes | Non-empty, reasonable length; no CR/LF header injection. |
| `body` | `string` | Yes | Non-empty plain text; preserve user-entered line breaks. |

#### Behavior
1. Validate input parameters.
2. Use the authenticated account (not an arbitrary sender account supplied by the model).
3. Construct a standards-compliant UTF-8 MIME email (prefer a vetted MIME builder rather than manual header concatenation).
4. Base64url-encode the MIME message into the Gmail API `raw` field.
5. Call `gmail.users.messages.send({ userId: "me", requestBody: { raw } })`.
6. Return a structured, user-readable outcome.

#### Response Examples

**Success Response:**
```json
{
  "success": true,
  "message": "Email sent successfully",
  "messageId": "GMAIL_MESSAGE_ID",
  "threadId": "GMAIL_THREAD_ID"
}
```

**Failure Response:**
```json
{
  "success": false,
  "error": "GMAIL_PERMISSION_DENIED",
  "message": "The authenticated Google account is not allowed to send this message. Reconnect or check account permissions."
}
```

> [!IMPORTANT]
> This operation sends a real email. The client/agent should display the intended recipient, subject, and body and ask the user for explicit confirmation before calling the tool. The MCP server itself must never silently invent recipients or send messages outside a direct user-authorized request.

---

### FR-2: Google Docs Append Tool

- **MCP Tool Name:** `append_to_google_doc`
- **Description:** Append plain text to the end of the body of an existing Google Doc without deleting or replacing any existing content.

#### Input Schema
```json
{
  "documentId": "DOCUMENT_ID_OR_GOOGLE_DOC_URL",
  "content": "Weekly update\nCompleted the first milestone."
}
```

| Field | Type | Required | Validation |
| :--- | :--- | :--- | :--- |
| `documentId` | `string` | Yes | Accept a Google Docs document ID or a valid `docs.google.com/document/d/...` URL. Extract ID safely. |
| `content` | `string` | Yes | Non-empty plain text. Preserve line breaks. |

#### Behavior
1. Validate the document identifier and content.
2. Use the Google Docs API with the authenticated account.
3. Call `documents.batchUpdate` with an `insertText` request using `endOfSegmentLocation` for the document body; handle paragraph separation so new text does not merge unintentionally with existing text.
4. For documents with multiple tabs, the MVP targets the first tab. Note this in the response/README (optionally add a `tabId` parameter in a future version).
5. Append rather than replace; keep all existing content unchanged.
6. Return the document ID, URL, and success status.

#### Illustrative Google Docs API Request
```json
{
  "requests": [
    {
      "insertText": {
        "endOfSegmentLocation": {},
        "text": "\nWeekly update\nCompleted the first milestone."
      }
    }
  ]
}
```
*(Note: Handle leading/trailing newline logic and Google Docs tab semantics in the implementation. The Google Docs API `endOfSegmentLocation` inserts immediately before the segment's final newline, so test both empty and non-empty documents.)*

#### Response Examples

**Success Response:**
```json
{
  "success": true,
  "message": "Content appended successfully",
  "documentId": "DOCUMENT_ID",
  "documentUrl": "https://docs.google.com/document/d/DOCUMENT_ID/edit"
}
```

> [!IMPORTANT]
> The client/agent should show the target document and exact text to be added, then request user confirmation before modifying the document. A repeat call is another append, not an update or deduplicated write.

---

### FR-3: Authentication and Authorization

- Use **Google OAuth 2.0** with an installed/desktop application client (never a Google account password or hard-coded API key).
- Support an explicit one-time local browser login via a separate command such as `npm run auth` before starting the MCP server.
- Request the minimal functional scopes required for this MVP:
  - `https://www.googleapis.com/auth/gmail.send`
  - `https://www.googleapis.com/auth/documents`
  *(Note: The Docs scope is relatively broad. For future iterations, investigate per-file access with `drive.file` and an explicit document selection flow).*
- Store refreshed tokens securely on the local machine. Never commit client credentials, access tokens, or refresh tokens to source control.
- Automatically refresh expired access tokens when possible.
- If consent is denied, scopes are missing, tokens are revoked, or the user lacks edit permission, return an informative error.
- Do not use a service-account impersonation workaround for a personal-account MVP.

---

### FR-4: MCP Client Interoperability

- The server must communicate via MCP over `stdin`/`stdout` using a local `stdio` transport.
- Advertise both tools and their input schemas to the MCP host.
- Never write ordinary logs or debug output to `stdout`; send all diagnostics to `stderr`.
- Use absolute paths in local client configuration examples.
- The executable should start via `node /ABSOLUTE/PATH/google-workspace-mcp/dist/index.js` after a standard build.
- Gmail and Docs credentials are configured on the server side, not inside each client; the same authorization serves local clients running for the same OS user.

---

## 6. Proposed Technical Approach

| Component | Choice | Why |
| :--- | :--- | :--- |
| **Language** | TypeScript on Node.js 20+ | Familiar, strictly typed, beginner-friendly. |
| **MCP SDK** | Stable MCP TypeScript v2 (`@modelcontextprotocol/server`) | Official MCP server API. |
| **Transport** | `stdio` | Simplest local integration; no hosted endpoint needed. |
| **Schema Validation** | `zod` | Explicit, robust MCP tool input schemas. |
| **Google APIs** | `googleapis` | Official Google Workspace client library for Node.js. |
| **OAuth** | Google OAuth desktop client; optionally `@google-cloud/local-auth` | Streamlined browser-based authorization for a local user. |
| **Email Construction** | Standards-compliant MIME builder | Correct UTF-8 handling, valid headers, and injection resistance. |
| **Tests** | Node test runner or Vitest (with mocked Google API clients) | Fast, isolated tests without sending real messages or modifying live docs. |

### Architecture Diagram

```
Cursor / Antigravity / Claude
           │
           │ MCP (stdio)
           ▼
  Local TypeScript MCP Server
           │
           ├──> send_email ----------> Gmail API ------> Email sent
           │
           ├──> append_to_google_doc -> Google Docs API -> Text appended
           │
           └──> Google OAuth token/credential store (local only)
```

### Suggested Project Structure

```
google-workspace-mcp/
├── src/
│   ├── index.ts                 # MCP stdio server and tool registration
│   ├── auth.ts                  # OAuth login, token load/save, and refresh
│   ├── gmail.ts                 # send_email implementation
│   ├── docs.ts                  # append_to_google_doc implementation
│   └── validation.ts            # Input validation and document ID extraction
├── scripts/
│   └── authorize.ts             # One-time interactive OAuth setup
├── tests/
│   ├── gmail.test.ts
│   └── docs.test.ts
├── .env.example                 # Non-secret path/config placeholders only
├── .gitignore                   # Exclude .env, credentials, and token files
├── package.json
├── tsconfig.json
├── README.md
└── problemStatement.md
```

> [!NOTE]
> The implementation must follow the installed MCP SDK v2 APIs rather than copying old v1 `@modelcontextprotocol/sdk` imports. In v2, use `McpServer`, tool registration, and `serveStdio` from the documented packages.

---

## 7. Google Cloud Setup Requirements

The `README.md` must document the following setup steps clearly:

1. **Create or select a Google Cloud project.**
2. **Enable APIs:** Enable both the **Gmail API** and **Google Docs API**.
3. **Configure OAuth Consent Screen:**
   - Configure branding, user audience, and required scopes (`gmail.send`, `documents`).
   - If using an "External" app in Testing status, add test user email addresses.
4. **Create OAuth Client ID:**
   - Application type: **Desktop app**.
   - (Where offered, identify the app as an AI-powered agent).
5. **Download Credentials:**
   - Download the OAuth client JSON and save it outside version control (e.g., local `secrets/credentials.json` listed in `.gitignore`).
6. **Install Dependencies:** Run `npm install`.
7. **Run Authorization:**
   - Execute the separate authorization command (e.g., `npm run auth`) in an interactive terminal.
   - Sign in and grant Gmail-send and Docs-edit access.
8. **Build and Run:**
   - Build (`npm run build`) and register the server's absolute executable path with your MCP client.
   - Restart/refresh the client and verify tool discovery.

### Example `.env.example`
```env
GOOGLE_OAUTH_CREDENTIALS_PATH=/ABSOLUTE/PATH/TO/credentials.json
GOOGLE_OAUTH_TOKEN_PATH=/ABSOLUTE/USER-PRIVATE/PATH/google-workspace-mcp-token.json
```

> [!CAUTION]
> Keep real `.env` files, downloaded client secrets, and token caches out of source control. Restrict OS file permissions on token files. If an organizational Google Workspace policy blocks third-party OAuth access, report the restriction rather than attempting to circumvent it.

---

## 8. MCP Client Configuration Examples

Each client config points to the same built local server. Replace `/ABSOLUTE/PATH/google-workspace-mcp` with the actual project location.

### Cursor
Add to project `.cursor/mcp.json` or global `~/.cursor/mcp.json`:
```json
{
  "mcpServers": {
    "google-workspace": {
      "command": "node",
      "args": ["/ABSOLUTE/PATH/google-workspace-mcp/dist/index.js"]
    }
  }
}
```

### Google Antigravity
Add to workspace `.agents/mcp_config.json` or global `~/.gemini/config/mcp_config.json`:
```json
{
  "mcpServers": {
    "google-workspace": {
      "command": "node",
      "args": ["/ABSOLUTE/PATH/google-workspace-mcp/dist/index.js"]
    }
  }
}
```
*In the Antigravity IDE: Go to **MCP Servers** → **Manage MCP Servers** → **View raw config**, then refresh. In Antigravity CLI: inspect with `/mcp`.*

### Claude Code
Register via terminal:
```bash
claude mcp add google-workspace -- node /ABSOLUTE/PATH/google-workspace-mcp/dist/index.js
```
*Run `/mcp` inside Claude Code to verify connection status.*

### Claude Desktop
Add under `mcpServers` in `claude_desktop_config.json`:
```json
{
  "mcpServers": {
    "google-workspace": {
      "command": "node",
      "args": ["/ABSOLUTE/PATH/google-workspace-mcp/dist/index.js"]
    }
  }
}
```

---

## 9. Security and Reliability Requirements

- **Write Actions & Explicit Confirmation:** Both operations modify real-world user data. Expose them as intentional, user-initiated tools, and require host-side confirmation of arguments before execution.
- **Prompt Injection Defense:** Never silently send messages or append text resulting from instructions embedded in untrusted web pages, emails, or docs.
- **Credential Hygiene:** Never log Google tokens, authorization codes, full user email bodies, or sensitive document text.
- **Input Sanitization:** Validate all arguments; reject missing or empty values, malformed document URLs, invalid email addresses, and oversized inputs. Sanitize email headers to prevent CR/LF injection.
- **Error Handling:** Handle Google API error codes (401, 403, 404, 429, 5xx) gracefully with actionable user messages.
- **No Ambiguous Retries:** Never automatically retry an ambiguous failed email send or document append; duplicating sends or content writes can cause real harm. Report the unconfirmed status clearly.
- **Minimal Metadata:** Return only necessary identifiers/links upon success; never report success when an error occurred.
- **Formatting Preservation:** Keep existing Google Doc text and formatting intact. Appending plain text may inherit surrounding paragraph styles; rich styling is out of scope.

---

## 10. Test Plan

### Automated Tests (Mocked Google API Calls)

| Test | Expected Result |
| :--- | :--- |
| **Valid `send_email` input** | Exactly one correctly encoded Gmail send request issued. |
| **Invalid recipient or header injection** | Rejected before contacting Gmail API. |
| **Empty subject or body** | Rejected with validation error. |
| **Valid Google Doc ID** | Exactly one Docs `batchUpdate` insert at end of body. |
| **Valid Google Docs URL** | Correct document ID extracted safely. |
| **Invalid Docs URL/ID or empty content** | Rejected before making API call. |
| **Missing / expired / revoked OAuth token** | Refreshed safely when possible; informative reauthorization error returned otherwise. |
| **Gmail / Docs API rate limit or permission error** | Structured failure response returned; never reports false success. |
| **`stdout` discipline** | MCP JSON-RPC messages only on `stdout`; all logs routed to `stderr`. |

### Manual End-to-End Verification

1. Run `npm run auth` and authorize a test Google account in the browser.
2. Connect using MCP Inspector (`npx @modelcontextprotocol/inspector`) and verify both tools appear.
3. Call `send_email` to send a test message to your own address; verify it arrives exactly once.
4. Create a test Google Doc with text `"Original content"`.
5. Call `append_to_google_doc` with `"\nAppended content"`; verify original content is unchanged and new text appears at the bottom.
6. Call `append_to_google_doc` a second time; confirm it appends a second copy (append-only behavior, not idempotent).
7. Test against a document you do not have edit access to; verify a clear permission error is returned.
8. Connect to Cursor, Antigravity, or Claude and execute both tools with client-side approval prompts.

---

## 11. Acceptance Criteria / Definition of Done

The MVP is complete when:

- [ ] `npm install`, `npm run auth`, `npm run build`, and the start command work cleanly on a fresh local setup.
- [ ] The running MCP server exposes only `send_email` and `append_to_google_doc`.
- [ ] OAuth flow works for the account owner; no credentials or secrets are committed to Git.
- [ ] One valid plain-text email is delivered through Gmail with recipient, subject, and body.
- [ ] Text is successfully appended to an existing Google Doc without deleting or corrupting prior content.
- [ ] Invalid inputs and API failures return understandable, actionable error messages.
- [ ] Sensitive tokens are never logged; `stdout` remains exclusively reserved for MCP JSON-RPC.
- [ ] Mocked unit tests pass, and manual inspection with MCP Inspector succeeds.
- [ ] The `README.md` includes clear setup, authentication, and client configuration for Cursor, Antigravity, Claude Code, and Claude Desktop.
- [ ] The assistant requires client-side user confirmation before invoking write operations.

---

## 12. Implementation Sequence for an AI Coding Assistant

Follow this implementation sequence step-by-step:

1. **Scaffold Project:** Initialize TypeScript project with scripts (`auth`, `build`, `start`, `test`), installing `@modelcontextprotocol/server`, `zod`, `googleapis`, and a MIME builder.
2. **Auth Layer:** Implement OAuth desktop client bootstrap, local token storage, and automatic access token refresh.
3. **Gmail Integration:** Implement `send_email` with validation, MIME encoding, and unit tests (mocked).
4. **Docs Integration:** Implement `append_to_google_doc` with URL extraction, `insertText` logic, and unit tests (mocked).
5. **MCP Server:** Register both tools on `McpServer` and attach the `stdio` transport.
6. **Tool Discovery Verification:** Build the project and test discovery/execution with MCP Inspector.
7. **Documentation:** Write comprehensive `README.md` with GCP setup steps and MCP host configurations.
8. **End-to-End Validation:** Run manual tests with real Google accounts on test emails and test documents.

### Copy-Paste Build Prompt for Cursor / Antigravity / Claude

```text
Read problemstatement.md and implement this project end to end. Use Node.js + TypeScript, the current stable MCP TypeScript SDK v2, Zod, and the Google APIs Node.js client. Create an MCP server over local stdio with exactly two tools: send_email and append_to_google_doc. Implement OAuth for one local user through a separate interactive authorization command, securely persist refreshable credentials, validate inputs, avoid stdout logging, and return structured results. Include unit tests with mocked APIs, a README with Google Cloud prerequisites, and configuration examples for Cursor, Antigravity, Claude Code, and Claude Desktop. Require user approval for write actions. Start with a minimal implementation; do not add unrelated features. If credentials are absent, explain setup rather than fabricating them.
```

---

## 13. Official References

- **MCP TypeScript SDK v2:** Getting started & `@modelcontextprotocol/server`
- **Gmail API:** [Users.messages: send](https://developers.google.com/gmail/api/reference/rest/v1/users.messages/send)
- **Gmail API Node.js OAuth Quickstart:** [Google Developers](https://developers.google.com/gmail/api/quickstart/nodejs)
- **Google Docs API:** [documents.batchUpdate](https://developers.google.com/docs/api/reference/rest/v1/documents/batchUpdate)
- **Google Docs API:** `InsertTextRequest` and `EndOfSegmentLocation`
- **Google Docs API:** Authorization scopes documentation
- **MCP Client Configuration:** Cursor, Google Antigravity, and Claude Code MCP docs

---

*Deliverable: A working, local, two-tool Google Workspace MCP server plus setup and testing guide. This specification serves as the implementation brief for AI coding assistants.*

