# Architecture Design: Google Workspace MCP Server (`google-workspace-mcp`)

- **Document Version:** 1.0.0
- **Status:** Approved Architecture Specification
- **Target Specification:** [`problemstatement.md`](./problemstatement.md)
- **Runtime:** Node.js 20+ (LTS) / TypeScript (ES2022 / CommonJS or ESM)
- **Protocol:** Model Context Protocol (MCP) v2 via `stdio`

---

## 1. Executive Summary & Architectural Principles

The **Google Workspace MCP Server** is a lightweight, single-user, local Model Context Protocol service designed to bridge local AI coding assistants (Cursor, Google Antigravity, Claude Code, and Claude Desktop) with a user's authorized Google account.

It intentionally exposes a minimal attack surface consisting of exactly two write tools:
1. `send_email`: Send plain-text emails via the Gmail API.
2. `append_to_google_doc`: Append text to an existing Google Doc without overwriting existing contents.

### Core Architectural Principles

```
  ┌───────────────────────┐       ┌────────────────────────┐       ┌─────────────────────────┐
  │   Strict Boundary     │       │    Zero-Leak Logging   │       │   Fail-Safe Execution   │
  │ Model cannot execute  │  ───► │ Stdout is reserved for │  ───► │ No blind retries on     │
  │ actions without host  │       │ JSON-RPC. All logs go  │       │ ambiguous write         │
  │ approval.             │       │ to Stderr.             │       │ failures.               │
  └───────────────────────┘       └────────────────────────┘       └─────────────────────────┘
```

1. **Principle of Least Privilege:** Minimal OAuth scopes requested (`gmail.send`, `documents`). No drive exploration or broad mailbox reading.
2. **Deterministic Output & Stdout Isolation:** `stdout` is exclusively dedicated to MCP JSON-RPC framing. All runtime logs, diagnostics, and debug traces are directed strictly to `stderr`.
3. **Explicit Human-in-the-Loop Confirmation:** Write operations modify real-world state. The client host must present tool inputs to the user for explicit approval prior to tool execution.
4. **Idempotence & Ambiguity Safeguards:** Never perform automated retries on ambiguous network timeouts for email dispatch or document append operations, avoiding duplicate emails or duplicate paragraphs.
5. **Decoupled One-Time Authorization:** Authentication is conducted out-of-band through an interactive CLI command (`npm run auth`) to avoid blocking headless stdio sessions.

---

## 2. High-Level Architecture & System Context

### 2.1 System Context Diagram (C4 Level 1)

```mermaid
flowchart TD
    User([Developer / User])
    
    subgraph HostAgents [Local AI Assistant Host]
        Client[Cursor / Antigravity / Claude]
        LLM[Language Model]
    end

    subgraph MCPServer [google-workspace-mcp]
        ServerProc["Local MCP Server Process\n(Node.js + stdio)"]
        TokenStore[("Local Token Store\n(~/.credentials/token.json)")]
    end

    subgraph GoogleCloud [Google Cloud Platform]
        GoogleAuth["Google OAuth 2.0\nToken Endpoint"]
        GmailAPI["Gmail REST API\n(v1/users.messages/send)"]
        DocsAPI["Google Docs REST API\n(v1/documents/batchUpdate)"]
    end

    User -->|Prompts agent| Client
    Client <-->|Context & suggestions| LLM
    Client -->|Prompts user for confirmation| User
    User -->|Approves action| Client

    Client <-->|JSON-RPC 2.0 over stdio| ServerProc
    ServerProc <-->|Read / write refresh tokens| TokenStore
    ServerProc -->|OAuth token refresh| GoogleAuth
    ServerProc -->|MIME payload| GmailAPI
    ServerProc -->|BatchUpdate InsertText| DocsAPI
```

---

## 3. Subsystem Decomposition & Component Design

The server is structured into 5 cohesive modules:

```
google-workspace-mcp/
├── src/
│   ├── index.ts                 # MCP Server Lifecycle, Stdio Transport, Tool Wiring
│   ├── auth.ts                  # OAuth 2.0 Client, Token Manager & Auto-refresh
│   ├── gmail.ts                 # MIME Generator & Gmail API Dispatcher
│   ├── docs.ts                  # Google Docs URL Parser & batchUpdate Appender
│   └── validation.ts            # Zod Schemas, Header Injection & URL Regex Validators
├── scripts/
│   └── authorize.ts             # Interactive Out-of-band OAuth CLI Setup
└── tests/
    ├── gmail.test.ts            # Unit tests for send_email (mocked googleapis)
    ├── docs.test.ts             # Unit tests for append_to_google_doc (mocked)
    └── validation.test.ts       # Regex, URL, and header injection test suite
```

### 3.1 Component Breakdown

```mermaid
classDiagram
    class McpServerApp {
        +server: McpServer
        +registerTools(): void
        +startStdio(): Promise~void~
    }

    class AuthManager {
        -credentialsPath: string
        -tokenPath: string
        -oauth2Client: OAuth2Client
        +getAuthenticatedClient(): Promise~OAuth2Client~
        +refreshAccessTokenIfNeeded(): Promise~void~
        +saveTokens(tokens: Credentials): Promise~void~
        +loadTokens(): Promise~Credentials~
    }

    class GmailService {
        -authClient: OAuth2Client
        +sendEmail(to: string, subject: string, body: string): Promise~SendEmailResult~
        -buildMimeMessage(to: string, subject: string, body: string): string
    }

    class DocsService {
        -authClient: OAuth2Client
        +appendToDoc(documentIdOrUrl: string, content: string): Promise~AppendDocResult~
        -extractDocId(input: string): string
        -buildInsertRequest(text: string): docs_v1.Schema$Request
    }

    class ValidationModule {
        +sendEmailSchema: ZodSchema
        +appendDocSchema: ZodSchema
        +sanitizeHeader(val: string): string
        +extractDocumentId(urlOrId: string): string
    }

    McpServerApp --> ValidationModule : validates inputs with
    McpServerApp --> GmailService : routes send_email to
    McpServerApp --> DocsService : routes append_to_google_doc to
    GmailService --> AuthManager : gets OAuth2Client from
    DocsService --> AuthManager : gets OAuth2Client from
```

---

## 4. Sequence Diagrams & Runtime Flows

### 4.1 One-Time Authorization Flow (`npm run auth`)

The authorization step is run once interactively in the terminal by the developer prior to registering the MCP server.

```mermaid
sequenceDiagram
    autonumber
    actor Dev as Developer
    participant Script as scripts/authorize.ts
    participant Loopback as Local HTTP Server (Port 3000)
    participant Browser as System Web Browser
    participant GoogleAuth as Google OAuth 2.0 Server
    participant Disk as Local Token Store

    Dev->>Script: npm run auth
    Script->>Script: Read credentials.json (ClientId, ClientSecret)
    Script->>Loopback: Start temporary HTTP listener on localhost:3000
    Script->>Browser: Open consent URL with scopes: gmail.send, documents
    Browser->>GoogleAuth: Request user authorization
    GoogleAuth->>Dev: Show consent screen & scope approvals
    Dev->>GoogleAuth: Approve access
    GoogleAuth->>Browser: Redirect to http://localhost:3000/oauth2callback?code=AUTH_CODE
    Browser->>Loopback: HTTP GET /oauth2callback?code=AUTH_CODE
    Loopback->>Script: Receive AUTH_CODE
    Script->>GoogleAuth: Exchange AUTH_CODE for Access & Refresh Tokens
    GoogleAuth-->>Script: Return { access_token, refresh_token, expiry_date }
    Script->>Disk: Securely write tokens to token file (chmod 600)
    Script->>Loopback: Return 200 OK HTML "Authorization successful"
    Script->>Loopback: Close HTTP server
    Script->>Dev: Output success message to terminal & exit
```

---

### 4.2 Tool Execution Flow: `send_email`

```mermaid
sequenceDiagram
    autonumber
    actor User as Developer / User
    participant Host as MCP Host (Cursor/Antigravity/Claude)
    participant MCP as index.ts (McpServer)
    participant Val as validation.ts
    participant Auth as auth.ts
    participant Gmail as gmail.ts
    participant API as Gmail API (Google)

    Host->>MCP: JSON-RPC tools/call: send_email { to, subject, body }
    MCP->>Val: Parse and validate input (Zod)
    alt Validation Failure
        Val-->>MCP: Throw ZodError / header injection detected
        MCP-->>Host: Return isError: true, error message
    end

    MCP->>Auth: getAuthenticatedClient()
    Auth->>Auth: Check token expiry; refresh if expired
    Auth-->>MCP: Active OAuth2Client instance

    MCP->>Gmail: sendEmail(to, subject, body)
    Gmail->>Gmail: Construct RFC 2822 / MIME structure (UTF-8, Base64url encoded)
    Gmail->>API: users.messages.send({ userId: 'me', requestBody: { raw } })
    
    alt API Success
        API-->>Gmail: 200 OK { id: "msg_123", threadId: "th_456" }
        Gmail-->>MCP: { success: true, messageId, threadId }
        MCP-->>Host: JSON-RPC Result: { success: true, messageId: "msg_123" }
    else API Error (403 / 401 / 400)
        API-->>Gmail: Error response
        Gmail-->>MCP: Format actionable error (Auth / Quota / Invalid)
        MCP-->>Host: JSON-RPC Result: { success: false, error: "GMAIL_PERMISSION_DENIED" }
    end
```

---

### 4.3 Tool Execution Flow: `append_to_google_doc`

```mermaid
sequenceDiagram
    autonumber
    participant Host as MCP Host
    participant MCP as index.ts
    participant Docs as docs.ts
    participant API as Google Docs API

    Host->>MCP: JSON-RPC tools/call: append_to_google_doc { documentId, content }
    MCP->>Docs: appendToDoc(documentId, content)
    Docs->>Docs: Extract Document ID (handle raw ID or full docs.google.com URL)
    Docs->>Docs: Format content with leading newline (\n) to prevent word collision
    Docs->>API: documents.batchUpdate({ documentId, requestBody: { requests: [insertText] } })
    alt Success
        API-->>Docs: 200 OK
        Docs-->>MCP: { success: true, documentId, documentUrl }
        MCP-->>Host: JSON-RPC Result: { success: true, documentUrl: "https://docs..." }
    else Not Found / Forbidden (404 / 403)
        API-->>Docs: Error response
        Docs-->>MCP: Error with guidance (e.g. "Doc not found or account lacks edit permission")
        MCP-->>Host: JSON-RPC Result: { success: false, error: "DOCS_NOT_FOUND_OR_FORBIDDEN" }
    end
```

---

## 5. Module Technical Specifications

### 5.1 `src/validation.ts`

Responsible for input boundary validation, normalization, and sanitization before hitting any business logic or network endpoints.

#### Requirements & Logic
- **Email Validation:** RFC 5322 compliant regex for destination email (`to`).
- **Header Injection Shield:**
  - `to` and `subject` must be inspected for Carriage Return (`\r`, `0x0D`) and Line Feed (`\n`, `0x0A`).
  - If CR/LF characters are discovered in single-line headers, reject immediately with `VALIDATION_ERROR`.
- **Document Identifier Extraction:**
  - Regex pattern: `/docs\.google\.com\/document\/d\/([a-zA-Z0-9_-]+)/`
  - If a full URL is supplied, safely extract capturing group 1.
  - If an alphanumeric string matching `/^[a-zA-Z0-9_-]{25,}$/` is provided, treat directly as `documentId`.
  - Otherwise, reject as invalid document ID/URL.
- **Content Hygiene:**
  - Reject empty or whitespace-only inputs.
  - Enforce reasonable character limits (e.g., maximum 50,000 characters per single append request to prevent runaway memory exhaustion).

---

### 5.2 `src/auth.ts`

Manages OAuth 2.0 lifecycle, credential paths, file encryption/permissions, and automatic token refresh.

```typescript
export interface AuthConfig {
  credentialsPath: string; // Path to Google Cloud OAuth client JSON
  tokenPath: string;       // Path to saved refresh/access tokens
}

export class AuthManager {
  private oauth2Client: OAuth2Client;
  
  // Loads client_id and client_secret from credentialsPath
  async initialize(): Promise<void>;
  
  // Loads token file, sets credentials, verifies expiration, and auto-refreshes
  async getAuthenticatedClient(): Promise<OAuth2Client>;
  
  // Persists refreshed tokens to disk safely
  async saveTokens(tokens: Credentials): Promise<void>;
}
```

#### Token Expiration & Refresh Flow
1. Check `oauth2Client.credentials.expiry_date`.
2. If token is expired or within 60 seconds of expiration:
   - Call `oauth2Client.refreshAccessToken()`.
   - On refresh, listen to the `'tokens'` event and persist the updated credentials to `tokenPath`.
3. If no refresh token is present, throw `REAUTH_REQUIRED_ERROR` instructing the user to run `npm run auth`.

---

### 5.3 `src/gmail.ts`

Constructs standard MIME messages and interacts with the Gmail API.

#### MIME Assembly Architecture
```typescript
/**
 * Assembles an RFC 2822 compliant MIME message.
 * Ensures UTF-8 subject encoding via RFC 2047: =?UTF-8?B?...?=
 */
function createMimeMessage(params: {
  from?: string;
  to: string;
  subject: string;
  body: string;
}): string {
  const encodedSubject = `=?UTF-8?B?${Buffer.from(params.subject, 'utf-8').toString('base64')}?=`;
  
  const mimeLines = [
    `To: ${params.to}`,
    `Subject: ${encodedSubject}`,
    `Content-Type: text/plain; charset=utf-8`,
    `Content-Transfer-Encoding: base64`,
    `MIME-Version: 1.0`,
    ``,
    Buffer.from(params.body, 'utf-8').toString('base64'),
  ];
  
  const rawMime = mimeLines.join('\r\n');
  return Buffer.from(rawMime)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, ''); // Base64url encode for Gmail API
}
```

---

### 5.4 `src/docs.ts`

Interacts with the Google Docs REST API (`documents.batchUpdate`).

#### Google Docs Append Logic
- Google Docs document bodies terminate with an implicit structural newline.
- Inserting text with `endOfSegmentLocation: {}` places the text directly before the terminal newline.
- To prevent unintentional concatenation with previous text (e.g., merging with the previous sentence), the appended content must be prefixed with a newline (`\n`) if it does not already start with one.
- **Tab Handling (MVP):** By default, requests target the document's primary body (Tab 1). Future iterations may accept an optional `tabId`.

```json
{
  "requests": [
    {
      "insertText": {
        "endOfSegmentLocation": {},
        "text": "\n### Weekly Update\nMilestone 1 delivered successfully."
      }
    }
  ]
}
```

---

### 5.5 `src/index.ts` (MCP Server & Transport)

Uses `@modelcontextprotocol/sdk` (or `@modelcontextprotocol/server`) to expose tool schemas and handle requests over `stdio`.

```typescript
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

const server = new McpServer({
  name: "google-workspace-mcp",
  version: "1.0.0",
});

// Register send_email
server.tool(
  "send_email",
  "Send a plain-text email from the authorized Google account.",
  {
    to: z.string().email().describe("Recipient email address"),
    subject: z.string().min(1).describe("Email subject line"),
    body: z.string().min(1).describe("Plain text body of the email"),
  },
  async ({ to, subject, body }) => {
    // Execution handler with try-catch and structured error return
  }
);

// Register append_to_google_doc
server.tool(
  "append_to_google_doc",
  "Append plain text to the end of an existing Google Doc without deleting existing content.",
  {
    documentId: z.string().min(1).describe("Google Doc ID or full docs.google.com URL"),
    content: z.string().min(1).describe("Plain text content to append"),
  },
  async ({ documentId, content }) => {
    // Execution handler
  }
);
```

---

## 6. Security & Reliability Architecture

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                             Security Perimeter                              │
│                                                                             │
│   [ Host Prompt / Untrusted Context ]                                       │
│          │                                                                  │
│          ▼                                                                  │
│   ┌────────────────────────────────┐                                        │
│   │ Client Confirmation Gate       │ ◄── User must review:                  │
│   │ (Human-in-the-Loop)            │     - Recipient & Subject              │
│   └──────────────┬─────────────────┘     - Doc ID & Appended Text           │
│                  │                                                          │
│                  ▼                                                          │
│   ┌────────────────────────────────┐                                        │
│   │ Input Validation Engine        │ ◄── Rejects CR/LF header injections    │
│   │ (Zod & Custom Sanitizers)      │     Rejects invalid email/Doc URLs     │
│   └──────────────┬─────────────────┘                                        │
│                  │                                                          │
│                  ▼                                                          │
│   ┌────────────────────────────────┐                                        │
│   │ Local Credential Sandbox       │ ◄── Tokens stored in local file (0600) │
│   │ (Never exposed via JSON-RPC)   │     Never committed to Git             │
│   └──────────────┬─────────────────┘                                        │
│                  │                                                          │
│                  ▼                                                          │
│   ┌────────────────────────────────┐                                        │
│   │ Dedicated Stdio Framing        │ ◄── JSON-RPC 2.0 strictly on stdout    │
│   │ (Stderr Diagnostics Only)      │     No leak of token/body to logs      │
│   └────────────────────────────────┘                                        │
└─────────────────────────────────────────────────────────────────────────────┘
```

### 6.1 Threat Modeling & Mitigations

| Threat | Risk Level | Mitigation Strategy |
| :--- | :--- | :--- |
| **Email Header Injection (CRLF)** | High | Validation parses headers strictly, stripping/rejecting `\r` and `\n` in `to` and `subject`. Base64 MIME encoding prevents raw header splitting. |
| **Prompt Injection Write Abuse** | High | Tools perform destructive/external writes. Server relies on client-side human-in-the-loop review before dispatch. |
| **Accidental Token Leakage** | Critical | Tokens stored in user-home directory or path ignored by `.gitignore`. Zero logging of credentials; logs only print masked error codes. |
| **Silent Overwriting of Documents** | High | The API call only uses `InsertTextRequest` with `endOfSegmentLocation`. Delete/replace requests are completely omitted from the codebase. |
| **Stdout Protocol Desynchronization** | Medium | Redirect `console.log` internally to `console.error`. Wrap all stderr logging in prefix tag `[google-workspace-mcp]`. |

---

## 7. Error Handling Matrix

Every tool invocation returns a deterministic, machine-readable JSON structure. It never throws unhandled exceptions that break the stdio transport.

```json
{
  "success": false,
  "error": "ERROR_CODE",
  "message": "Human-readable actionable explanation."
}
```

| Error Code | HTTP / Cause | Actionable User Guidance |
| :--- | :--- | :--- |
| `VALIDATION_ERROR` | Schema rejection or invalid regex | "Invalid recipient email address or malformed document URL." |
| `AUTH_TOKEN_MISSING` | No token file found | "Authorization required. Run `npm run auth` in your terminal to connect your Google account." |
| `AUTH_TOKEN_EXPIRED` | Refresh token revoked/expired | "Google authorization has expired or was revoked. Run `npm run auth` to re-authenticate." |
| `GMAIL_PERMISSION_DENIED` | 403 Forbidden | "The connected account does not have permission to send emails via Gmail API." |
| `DOCS_NOT_FOUND` | 404 Not Found | "The requested Google Doc does not exist or has not been shared with the authorized account." |
| `DOCS_PERMISSION_DENIED` | 403 Forbidden | "The authorized account only has view access. Edit permission is required to append text." |
| `NETWORK_TIMEOUT` | Connection failure | "Network connection timed out. Do not re-run without checking whether the operation succeeded." |

---

## 8. Test Plan & Mocking Architecture

The test harness uses **Vitest** (or Node.js native test runner) to deliver sub-second, isolated test executions without contacting Google servers or sending live emails.

```
tests/
├── auth.test.ts          # Validates token parsing, expiration math, and file saving
├── validation.test.ts    # Tests valid/invalid emails, CRLF injection, Doc URL regex
├── gmail.test.ts         # Mocks google.gmail({ version: 'v1' }) send method
└── docs.test.ts          # Mocks google.docs({ version: 'v1' }) batchUpdate method
```

### Mocking Strategy Example (`tests/gmail.test.ts`)
```typescript
import { vi, describe, it, expect } from "vitest";
import { GmailService } from "../src/gmail.js";

vi.mock("googleapis", () => {
  const sendMock = vi.fn().mockResolvedValue({
    data: { id: "test-msg-id-123", threadId: "test-thread-id-456" },
  });
  return {
    google: {
      gmail: () => ({
        users: {
          messages: {
            send: sendMock,
          },
        },
      }),
    },
  };
});
```

---

## 9. MCP Client Configuration Reference

All target clients connect to the compiled JavaScript bundle via local `stdio`.

```
/ABSOLUTE/PATH/TO/google-workspace-mcp/dist/index.js
```

### Client Architecture Matrix

| Host Client | Config File Location | Config Type |
| :--- | :--- | :--- |
| **Cursor** | `.cursor/mcp.json` or `~/.cursor/mcp.json` | JSON block under `mcpServers` |
| **Google Antigravity** | `.agents/mcp_config.json` or `~/.gemini/config/mcp_config.json` | JSON block under `mcpServers` |
| **Claude Code** | Terminal execution via `claude mcp add` | CLI command registering node process |
| **Claude Desktop** | `claude_desktop_config.json` | JSON block under `mcpServers` |

---

## 10. Summary Checklist for Implementation

- [ ] Project initialized with TypeScript, Node 20+, and `package.json` scripts (`build`, `start`, `auth`, `test`).
- [ ] Dependencies: `@modelcontextprotocol/sdk`, `googleapis`, `zod`, `dotenv`.
- [ ] `src/validation.ts` created with injection-resistant schemas and URL parsers.
- [ ] `src/auth.ts` and `scripts/authorize.ts` created for standalone browser OAuth.
- [ ] `src/gmail.ts` implemented with clean MIME generation and base64url encoding.
- [ ] `src/docs.ts` implemented with `endOfSegmentLocation` batch update logic.
- [ ] `src/index.ts` connecting both tools over `stdio`.
- [ ] Unit tests with 100% mocked Google APIs.
- [ ] Comprehensive `README.md` with step-by-step Google Cloud OAuth configuration.

