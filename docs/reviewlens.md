# Workspace delivery setup

The existing MCP server has been extended in place. ReviewLens starts its compiled
`dist/src/index.js` over stdio, using the server directory as its working directory.
The server loads its own `.env` and existing OAuth files. Credentials are not
copied into ReviewLens. Original send/append tools remain available to other
clients; ReviewLens cannot invoke them.

## One action needed from the operator

The saved authorization lacks the added Google permissions. Open PowerShell:

```powershell
cd "C:\Users\jagat\AI-Projects\Custom MCP Server"
npm run auth
```

Sign in through the browser and approve the permissions. When it says
**Authorization Successful**, return to ReviewLens. Never paste credentials or
tokens into chat. Keep the existing Cloud project and OAuth client. If an API is
disabled, enable **Google Drive API** in the same project; Gmail and Docs APIs
must remain enabled.

Scopes now include `gmail.send`, `documents`, `gmail.compose` and `drive` under
`https://www.googleapis.com/auth/`. The first two preserve existing functionality.
The Drive scope is broad: the headless connection accesses a pre-existing folder
supplied by URL, without Google Picker per-file authorization. ReviewLens limits
document operations to the configured folder and its managed documents. Gmail
operations remain draft-only, though Google offers no draft-only OAuth scope.
See Google's [draft guide](https://developers.google.com/workspace/gmail/api/guides/drafts)
and [Drive scope guide](https://developers.google.com/workspace/drive/api/guides/api-specific-auth).

## Verify access

From the ReviewLens folder:

```powershell
.\.venv\Scripts\python.exe -m reviewlens.delivery --connection config/mcp.local.json
.\.venv\Scripts\python.exe -m reviewlens.delivery --connection config/mcp.local.json --verify-access
```

The first command discovers tools and checks schemas. The second checks saved
authorization, uses the server's existing authentication manager, verifies folder
add-file permission, obtains the connected account identity, and checks draft read
access. It creates no Doc or draft. Identity and server error payloads are not
printed. Scope strings alone are not a live permission check.

Exit code 0 means verification/delivery succeeded, 1 means failure or hold, and 2
means discovery succeeded but live access remains unchecked.

## Local configuration

The supplied folder and recipient are saved in ignored `config/mcp.local.json`.
Ignored `config/reviewlens.json` references it through `delivery_connection`.
For another machine, copy `config/mcp.example.json`, replace its placeholder paths,
folder ID and recipient, and authenticate the existing server on that machine.

`REVIEWLENS_MCP_CONNECTION` overrides the settings connection path and means a
local JSON file, not a URL. Only stdio is implemented. Settings paths resolve
against the settings file; a standalone environment path resolves against the
current directory. Connection `cwd` resolves against the connection JSON.
`REVIEWLENS_GMAIL_RECIPIENT` optionally overrides the recipient. Destination
changes on an existing checkpoint produce a hold. ReviewLens does not load `.env`
automatically; model authentication stays in `REVIEWLENS_LLM_API_KEY`.
Treat the connection JSON as trusted executable configuration. Its command and
arguments start the server directly, without a shell. Never embed secrets.

## Mapped tools

Every operation maps to its corresponding `reviewlens_` tool; exact input schemas
are checked. Unsupported adapters and email sending are rejected.

| Operation suffix | Required inputs |
| --- | --- |
| `authorization_status` | none; returns only status flags |
| `access_check` | `folderId` |
| `document_create`, `document_lookup` | `folderId`, `title` |
| `document_read` | `documentId` |
| `document_update` | `documentId`, `content` |
| `draft_create` | `to`, `subject`, `body` |
| `draft_lookup` | `subject` |
| `draft_read` | `draftId` |
| `draft_update` | `draftId`, `to`, `subject`, `body` |

Docs receive a ReviewLens ownership marker. Updates use a revision precondition,
A4 pages, 36-point margins and 11-point Arial. Extra tabs or visible objects cause
a hold. Lookup paginates and matches folder/title or exact draft subject. Readback
checks full document text and draft ID, DRAFT label, recipient, no CC/BCC, subject
and full body/link. Fixed formatting is not proof of one-page pagination.

## Deliver a validated stored note

Phase 5 can run separately from the future Phase 6 batch. After storing analysis
and a validated pulse, pass its actual snapshot ID:

```powershell
.\.venv\Scripts\python.exe -m reviewlens.delivery --config config/reviewlens.json --deliver-snapshot 1
```

The ID is an example. The configured sample database currently has no saved
validated pulse. No weekly report was published during setup. Delivery reloads
and revalidates the note against stored evidence before any Workspace write.

SQLite checkpoints save remote IDs and progress. An OS file lock excludes other
delivery processes using this database on this machine; it releases on process
death. Leave the `.delivery.lock` file in place. Identical completed runs verify
remote state without writes. Changed validated inputs reuse saved IDs. Drafts
contain fixed review text and the verified Doc link, so updates are only needed
when those fields differ.

After an uncertain create, reuse only a unique verified match. Ambiguity, content
or recipient mismatch, or no visible match after uncertainty causes a hold.
Google write retries are disabled. Initial confirmed absence permits creation.
Never delete a checkpoint to bypass uncertainty; inspect remote artifacts and
reconcile IDs first. Removed/sent/edited completed drafts and removed/moved/edited
completed Docs hold. Changed validated inputs update existing artifacts without
merging manual edits. Supported deployment uses a local database on one machine.

## Tests and remaining acceptance

Run `python -m unittest discover -s tests` in ReviewLens, and `npm run build` and
`npm test` in the existing server. Recovery tests use connector doubles; server
tests mock Google APIs. Live acceptance still needs Google approval, a validated
real note, Doc/draft readback, stakeholder access, and visual page-count checking.
The Phase 6 batch and scheduler are not part of this change.

`server-extension/` contains installed source changes and tests for review.
The running server stays in its original external folder. No OAuth files were
copied into the staging directory. This workspace has no Git repository; no
commits were made.
