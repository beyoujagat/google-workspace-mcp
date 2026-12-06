# Deployment Plan: Google Workspace MCP Server (`google-workspace-mcp`)

## 1. Hosting Decision: Vercel Only vs. Vercel + Render

**Short answer: You do NOT need both Vercel and Render. Deploying on Vercel alone is fine** once the server is adapted from local `stdio` to stateless HTTP.

### Why you don't need both
This repository contains **only a backend service** (an MCP server exposing Gmail, Google Docs, Google Drive, and ReviewLens tools)—there is no separate frontend web app. Using both Vercel and Render would mean splitting nothing or deploying the same backend twice. You only need **one** hosting provider.

### Why the current code cannot deploy directly yet
Currently, `google-workspace-mcp` is built strictly as a **local CLI/stdio process**:
1. **Transport (`src/index.ts`)**: Uses `StdioServerTransport`, which communicates over local `stdin`/`stdout` pipes rather than HTTP(S).
2. **File-based OAuth (`src/auth.ts`)**: Reads `credentials.json` and `token.json` from local disk (`getAuthPaths()`) and writes refreshed tokens back to disk (`saveTokens()`). On Vercel, the deployment filesystem is read-only and ephemeral, and `.gitignore` intentionally excludes `credentials.json`, `token.json`, and `secrets/`.

### Vercel vs. Render Comparison for This Project

| Criteria | **Vercel (Recommended — Single Host)** | **Render (Alternative — Single Host)** |
| :--- | :--- | :--- |
| **Fit for this repo** | Ideal once converted to **stateless Streamable HTTP** (`WebStandardStreamableHTTPServerTransport`). | Good if you want a traditional long-running Express/Node HTTP server. |
| **Cold starts / Sleep** | Fast serverless startup; no 15-minute idle sleep penalty. | Free tier spins down after 15 minutes of inactivity (~30–50s wake latency). |
| **MCP Transport** | Stateless Streamable HTTP (`sessionIdGenerator: undefined`). | Stateful or stateless Streamable HTTP, or legacy long-lived SSE. |
| **Filesystem / Tokens** | No persistent local disk; must read Google OAuth secrets from **Vercel Environment Variables** (or external KV). | Ephemeral disk on free tier; also requires env vars (or a paid Persistent Disk) for tokens. |
| **Timeout Limits** | Google API calls in `src/reviewlens.ts` use a `15000ms` timeout, well within Vercel function limits. | No serverless request timeout ceiling for standard HTTP requests. |

**Recommendation:** Deploy **only on Vercel** using stateless Streamable HTTP, while keeping `StdioServerTransport` in `src/index.ts` for local development.

---

## 2. Target Architecture on Vercel

```text
MCP Client (Cursor / Antigravity / Claude Code / MCP Inspector)
   │  HTTPS POST /api/mcp (Authorization: Bearer <MCP_AUTH_TOKEN>)
   ▼
Vercel Serverless Function (api/mcp.ts)
   ├── Bearer Token Auth Check (rejects unauthenticated callers with 401)
   ├── WebStandardStreamableHTTPServerTransport (stateless mode)
   ├── createMcpServer(authManager)  ──► send_email, append_to_google_doc, reviewlens_*
   └── AuthManager (reads GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REFRESH_TOKEN from env)
          │
          ▼
   Google OAuth2 / Gmail / Docs / Drive APIs
```

---

## 3. Required Code Changes Before Deployment

### Step 1: Extract a Shared Server Factory (`src/server.ts`)
Currently, `src/index.ts` creates `McpServer`, registers `send_email`, `append_to_google_doc`, and `registerReviewLensTools`, and immediately binds `StdioServerTransport`.

- Move `McpServer` creation and tool registration into a reusable `createMcpServer(authManager: AuthManager): McpServer` function in `src/server.ts`.
- Keep `src/index.ts` as the local `stdio` entrypoint calling `createMcpServer(new AuthManager())` + `StdioServerTransport`.
- In serverless mode (`api/mcp.ts`), create a fresh `McpServer` and transport per request so no request state leaks across invocations.

### Step 2: Support Environment-Variable OAuth in `src/auth.ts`
Update `AuthManager` (`src/auth.ts`) so it supports **environment-variable credentials** in addition to local files:

- **New env vars to support:**
  - `GOOGLE_CLIENT_ID`
  - `GOOGLE_CLIENT_SECRET`
  - `GOOGLE_REFRESH_TOKEN`
  - *(Optional alternative: `GOOGLE_OAUTH_CREDENTIALS_JSON` and `GOOGLE_OAUTH_TOKEN_JSON` as raw JSON strings)*
- **Behavior:**
  - If `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, and `GOOGLE_REFRESH_TOKEN` are set, initialize `google.auth.OAuth2` directly in memory without reading `credentials.json` or `token.json` from disk.
  - On `client.on("tokens", ...)`, avoid failing if `saveTokens()` cannot write to a read-only filesystem; log token-refresh status to `stderr` only.
  - Keep existing `loadCredentialsJson()` / `loadTokens()` fallback when env vars are absent so local `npm run auth` and `stdio` workflows continue working unchanged.
  - Ensure `reviewlens_authorization_status` in `src/reviewlens.ts` also recognizes env-var credentials (currently it checks `loadCredentialsJson` and `loadTokens` on disk).

> **Important Google OAuth Caveat (7-Day Expiry):**  
> If your Google Cloud OAuth Consent Screen is still in **Testing** mode, Google expires refresh tokens after **7 days**. Before relying on a deployed Vercel server long-term, either publish the OAuth app to **Production** (using your own account) or plan to re-run `npm run auth` weekly and update `GOOGLE_REFRESH_TOKEN` in Vercel.

### Step 3: Add the Vercel Serverless Endpoint (`api/mcp.ts` & `api/health.ts`)
Your installed `@modelcontextprotocol/sdk` (`v1.32.2`) includes `WebStandardStreamableHTTPServerTransport` (`@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js`), which uses Web Standard `Request` / `Response` APIs and works cleanly in Vercel Functions.

1. **`api/mcp.ts`:**
   - Validate `Authorization: Bearer <MCP_AUTH_TOKEN>` using `crypto.timingSafeEqual` before handling any MCP request. Return `401 Unauthorized` if missing or invalid. *(Never expose an unauthenticated MCP endpoint—this server holds `gmail.send`, `gmail.compose`, `documents`, and `drive` scopes.)*
   - Handle `POST` (and `GET` / `DELETE` as routed by the transport, returning `405` if unsupported in stateless mode) via:
     ```ts
     const transport = new WebStandardStreamableHTTPServerTransport({
       sessionIdGenerator: undefined, // Stateless mode for Vercel serverless
     });
     const server = createMcpServer(new AuthManager());
     await server.connect(transport);
     return transport.handleRequest(request);
     ```
2. **`api/health.ts`:**
   - Simple `GET` handler returning `{ status: "ok", service: "google-workspace-mcp" }` (`200 OK`) without leaking environment variables or auth status.

### Step 4: Add `vercel.json` & Verify TypeScript Config
Create `vercel.json` in the project root:
```json
{
  "$schema": "https://openapi.vercel.sh/vercel.json",
  "functions": {
    "api/mcp.ts": {
      "maxDuration": 30
    }
  },
  "rewrites": [
    { "source": "/mcp", "destination": "/api/mcp" }
  ]
}
```
Also verify `tsconfig.json`:
- Since `package.json` uses `"type": "module"` and `tsconfig.json` uses `"module": "NodeNext"`, ensure imports inside `api/mcp.ts` referencing `../src/...` use `.js` extensions (e.g. `../src/server.js`) so Vercel's TypeScript/ESM build resolves them cleanly.

---

## 4. Step-by-Step Deployment Procedure

### Phase 1: Prepare Credentials Locally
1. Ensure you have already completed Google Cloud OAuth setup and run:
   ```bash
   npm run auth
   ```
2. Extract the three values from your local `credentials.json` and `token.json` (do **not** commit either file—confirm `git status` never tracks them):
   - `GOOGLE_CLIENT_ID` (from `credentials.json` -> `installed.client_id` or `web.client_id`)
   - `GOOGLE_CLIENT_SECRET` (from `credentials.json` -> `installed.client_secret` or `web.client_secret`)
   - `GOOGLE_REFRESH_TOKEN` (from `token.json` -> `refresh_token`)
3. Generate a strong random API secret for your MCP endpoint (`MCP_AUTH_TOKEN`), e.g.:
   ```bash
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   ```

### Phase 2: Local Verification Before Pushing
1. Run the unit test suite and TypeScript build:
   ```bash
   npm test
   npm run build
   ```
2. Add unit tests covering:
   - `AuthManager` initializing from `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` / `GOOGLE_REFRESH_TOKEN` without disk files.
   - `api/mcp.ts` rejecting missing/invalid `Authorization: Bearer` tokens with `401` and accepting valid requests.
3. Optionally test locally with Vercel CLI (`vercel dev`) and MCP Inspector:
   ```bash
   npx @modelcontextprotocol/inspector
   ```
   Connect using **Streamable HTTP** to `http://localhost:3000/api/mcp` with header `Authorization: Bearer <MCP_AUTH_TOKEN>`.

### Phase 3: Deploy to Vercel
1. Install Vercel CLI (or connect your GitHub repository in the Vercel dashboard):
   ```bash
   npm i -g vercel
   vercel login
   vercel link
   ```
2. Configure Environment Variables in Vercel (**Project Settings -> Environment Variables**, or via CLI):
   - `GOOGLE_CLIENT_ID`
   - `GOOGLE_CLIENT_SECRET`
   - `GOOGLE_REFRESH_TOKEN`
   - `MCP_AUTH_TOKEN`
   *(Enable for **Production** and **Preview** if testing preview branches.)*
3. Deploy to production:
   ```bash
   vercel --prod
   ```

### Phase 4: Post-Deployment Verification
1. **Health check:**
   ```bash
   curl -i https://<your-project>.vercel.app/api/health
   ```
   Expect `200 OK`.
2. **Auth guard check (must fail):**
   ```bash
   curl -i -X POST https://<your-project>.vercel.app/api/mcp \
     -H "Content-Type: application/json" \
     -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}'
   ```
   Expect `401 Unauthorized`.
3. **MCP tool discovery check (with token):**
   Connect via MCP Inspector (`npx @modelcontextprotocol/inspector`) to `https://<your-project>.vercel.app/mcp` with `Authorization: Bearer <MCP_AUTH_TOKEN>` and verify `send_email`, `append_to_google_doc`, and `reviewlens_*` tools appear.

### Phase 5: Connect Your AI Clients
Configure your MCP client (Cursor, Claude Code, Antigravity, etc.) to use the remote Streamable HTTP URL:

```json
{
  "mcpServers": {
    "google-workspace": {
      "url": "https://<your-project>.vercel.app/mcp",
      "headers": {
        "Authorization": "Bearer <MCP_AUTH_TOKEN>"
      }
    }
  }
}
```
*(If a client only supports `stdio`, wrap the remote endpoint locally using `npx -y mcp-remote https://<your-project>.vercel.app/mcp --header "Authorization: Bearer <MCP_AUTH_TOKEN>"`.)*

---

## 5. Security & Operational Checklist

- [ ] **No secrets in Git:** Confirm `credentials.json`, `token.json`, `secrets/`, and `.env` remain excluded by `.gitignore`.
- [ ] **Bearer auth enforced:** Every request to `/api/mcp` and `/mcp` verifies `MCP_AUTH_TOKEN` before invoking any Google API.
- [ ] **Stdout discipline preserved:** Local `stdio` mode (`src/index.ts`) still redirects logs to `stderr`.
- [ ] **No blind write retries preserved:** `send_email`, `append_to_google_doc`, and `reviewlens_*` remain non-retrying on uncertain network timeouts.
- [ ] **Single-user boundary understood:** The deployed Vercel server acts on behalf of the single Google account tied to `GOOGLE_REFRESH_TOKEN`. Only share `MCP_AUTH_TOKEN` with trusted clients/sessions.
- [ ] **OAuth expiry checked:** Verify whether Google Cloud OAuth Consent Screen is in *Testing* (7-day refresh token lifetime) or *Production*.

---

## 6. Rollback Plan

- **Instant rollback on Vercel:** Promote the previous known-good deployment in **Vercel Dashboard -> Deployments -> Promote to Production**, or run `vercel rollback`.
- **Credential revocation:** If `MCP_AUTH_TOKEN` or `GOOGLE_REFRESH_TOKEN` is suspected exposed:
  1. Rotate `MCP_AUTH_TOKEN` immediately in Vercel Environment Variables and redeploy.
  2. Revoke the OAuth app grant in Google Account Security (`myaccount.google.com/permissions`), re-run `npm run auth`, and update `GOOGLE_REFRESH_TOKEN`.
- **Fallback to local `stdio`:** Because `src/index.ts` remains intact, you can switch any MCP client back to local `node dist/src/index.js` at any time.
