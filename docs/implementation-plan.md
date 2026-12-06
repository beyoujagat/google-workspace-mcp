# Implementation Plan: Google Workspace MCP Server

- **Project:** `google-workspace-mcp`
- **Specification:** [`problemstatement.md`](./problemstatement.md)
- **Architecture:** [`architecture.md`](./architecture.md)
- **Status:** In Progress

---

## 1. Plan Overview

This implementation plan outlines the step-by-step roadmap to build, test, and package the `google-workspace-mcp` server. The goal is a production-ready, beginner-friendly local MCP server with `stdio` transport exposing two core tools:

1. `send_email`: Send plain-text emails via Gmail API.
2. `append_to_google_doc`: Append text to an existing Google Doc via Docs API.

---

## 2. Phased Implementation Roadmap

```mermaid
flowchart TD
    P1[Phase 1: Project Setup & Config] --> P2[Phase 2: Validation Subsystem]
    P2 --> P3[Phase 3: OAuth & Auth Setup]
    P3 --> P4[Phase 4: Gmail Tool]
    P3 --> P5[Phase 5: Docs Tool]
    P4 --> P6[Phase 6: MCP Server & Stdio]
    P5 --> P6
    P6 --> P7[Phase 7: Host Configurations & README]
    P7 --> P8[Phase 8: End-to-End Verification]
```

---

### Phase 1: Project Scaffolding & Dependencies
Initialize the TypeScript project structure, core configuration, and tooling.

- [x] Create `package.json` with ESM (`"type": "module"`), dependencies (`@modelcontextprotocol/sdk`, `googleapis`, `zod`, `dotenv`, `open`), and test runner (`vitest`).
- [x] Create `tsconfig.json` configured for Node.js 20+ (`NodeNext` module resolution, strict mode).
- [x] Create `.gitignore` to strictly exclude `.env`, credentials, tokens, and build artifacts.
- [x] Create `.env.example` with non-secret credential path placeholders.
- [x] Run `npm install` and verify dependency tree.

---

### Phase 2: Input Validation Subsystem (`src/validation.ts`)
Implement robust input parsing and security filters before any Google API calls.

- [x] Implement `send_email` input schema with Zod:
  - Valid RFC 5322 email regex for `to`.
  - Anti-CR/LF injection validation on `to` and `subject`.
  - Non-empty body validation.
- [x] Implement `append_to_google_doc` input schema with Zod:
  - Document ID parser handling both raw document IDs and full `docs.google.com/document/d/...` URLs.
  - Non-empty content validation.
- [x] Create unit tests in `tests/validation.test.ts`:
  - Test valid vs invalid emails.
  - Test header injection rejections (`\r`, `\n`).
  - Test various Google Doc URL patterns and ID extraction.

---

### Phase 3: Authentication & OAuth Engine (`src/auth.ts` & `scripts/authorize.ts`)
Build the one-time interactive OAuth workflow and runtime token auto-refresh logic.

- [x] Implement `src/auth.ts`:
  - Load OAuth credentials (`client_id`, `client_secret`) from configured path.
  - Load saved user tokens and detect expiration.
  - Auto-refresh expired access tokens using the refresh token.
  - Enforce secure file permissions on saved tokens (`chmod 0600` on POSIX / private ACLs).
- [x] Implement `scripts/authorize.ts` (`npm run auth`):
  - Interactive CLI tool using temporary local loopback HTTP server (port 3000).
  - Open system browser to Google consent screen for requested scopes (`gmail.send`, `documents`).
  - Catch authorization code from redirect, exchange for tokens, and persist to disk.
- [x] Create unit tests in `tests/auth.test.ts` (mocked token storage and refresh).

---

### Phase 4: Gmail Sending Integration (`src/gmail.ts`)
Implement standard MIME email packaging and dispatch.

- [x] Create RFC 2822 compliant MIME builder:
  - Format UTF-8 encoded subject line (`=?UTF-8?B?...?=`).
  - Assemble headers (`To`, `Subject`, `Content-Type`, `MIME-Version`).
  - Base64url encode the entire MIME payload.
- [x] Call `gmail.users.messages.send({ userId: "me", requestBody: { raw } })`.
- [x] Format structured response (`messageId`, `threadId`).
- [x] Map Google API errors to human-actionable error messages.
- [x] Create unit tests in `tests/gmail.test.ts` with mocked `googleapis`.

---

### Phase 5: Google Docs Append Integration (`src/docs.ts`)
Implement document appending without corrupting existing content.

- [x] Safely parse Google Doc ID from URL or raw ID.
- [x] Handle newline separation (prefix new content with `\n` if not already present).
- [x] Build `InsertTextRequest` targeting `endOfSegmentLocation: {}`.
- [x] Call `docs.documents.batchUpdate({ documentId, requestBody: { requests } })`.
- [x] Format structured response (`documentId`, `documentUrl`).
- [x] Map Google Docs errors (404 Not Found, 403 Forbidden).
- [x] Create unit tests in `tests/docs.test.ts` with mocked `googleapis`.

---

### Phase 6: MCP Server & Stdio Transport (`src/index.ts`)
Tie tools into the Model Context Protocol stdio transport.

- [x] Initialize `McpServer` with name `google-workspace-mcp`.
- [x] Register `send_email` tool with Zod schemas and handler.
- [x] Register `append_to_google_doc` tool with Zod schemas and handler.
- [x] Ensure strict `stdout` discipline (diagnostics and logs routed exclusively to `stderr`).
- [x] Connect and serve over `StdioServerTransport`.
- [x] Compile project with `npm run build` and verify output in `dist/`.

---

### Phase 7: Host Client Configurations & Documentation (`README.md`)
Create comprehensive user documentation and client registration snippets.

- [x] Write `README.md` containing:
  - Google Cloud Console setup guide (enabling APIs, creating Desktop OAuth client, setting test users).
  - Step-by-step local setup (`npm install`, credentials placement, `npm run auth`).
  - Client configuration examples with absolute path placeholders for:
    - **Cursor:** `.cursor/mcp.json`
    - **Google Antigravity:** `.agents/mcp_config.json`
    - **Claude Code:** Terminal command `claude mcp add ...`
    - **Claude Desktop:** `claude_desktop_config.json`
  - Troubleshooting guide for token expiry and Google API errors.

---

### Phase 8: Verification & Definition of Done
Confirm that all acceptance criteria are met.

- [x] Run automated test suite: `npm test` (all unit tests passing).
- [ ] Test tool discovery using MCP Inspector (`npx @modelcontextprotocol/inspector node dist/index.js`).
- [ ] Manual verification with a real test Google account:
  - Run `npm run auth`.
  - Send a test email to own address.
  - Append test content to a sample Google Doc.
  - Verify error handling on invalid email / inaccessible doc.

---

## 3. Progress Tracking Checklist

| Phase | Description | Status |
| :---: | :--- | :---: |
| **1** | Project Scaffolding & Setup | ✅ Completed |
| **2** | Validation Subsystem (`src/validation.ts`) | ✅ Completed |
| **3** | OAuth & Auth Setup (`src/auth.ts`, `scripts/authorize.ts`) | ✅ Completed |
| **4** | Gmail Tool (`src/gmail.ts`) | ✅ Completed |
| **5** | Docs Tool (`src/docs.ts`) | ✅ Completed |
| **6** | MCP Server Wiring (`src/index.ts`) | ✅ Completed |
| **7** | Client Configurations & Documentation (`README.md`) | ✅ Completed |
| **8** | Testing & Final Acceptance Verification | 🔄 Ready for Host Invocation |
