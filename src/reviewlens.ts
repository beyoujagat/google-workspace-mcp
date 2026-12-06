import { google, docs_v1, gmail_v1 } from "googleapis";
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { AuthManager } from "./auth.js";
import { getAuthPaths, loadCredentialsJson, loadEnvOAuthConfig, loadTokens, REQUIRED_SCOPES } from "./auth.js";
import { buildMimeMessage } from "./gmail.js";
import { sendEmailSchema } from "./validation.js";

// Never retry an uncertain write. ReviewLens reconciles against remote state.
const requestOptions = { retry: false, timeout: 15000 };
const id = z.string().regex(/^[a-zA-Z0-9_-]+$/);
const title = z.string().min(1).max(200).refine(s => !/[\r\n]/.test(s));
const content = z.string().min(1).max(20000);
const mime = "application/vnd.google-apps.document";
const escapeQuery = (s: string) => s.replace(/\\/g, "\\\\").replace(/'/g, "\\'");

export function documentText(elements: docs_v1.Schema$StructuralElement[] = []): string {
  return elements.map(e => {
    if (e.paragraph) return (e.paragraph.elements || []).map(x => x.textRun?.content || "").join("");
    if (e.table) return (e.table.tableRows || []).map(r =>
      (r.tableCells || []).map(c => documentText(c.content)).join("")).join("");
    return "";
  }).join("");
}

function singleTabBody(doc: docs_v1.Schema$Document) {
  const tabs = doc.tabs || [];
  if (tabs.length !== 1 || (tabs[0].childTabs || []).length || !tabs[0].documentTab?.body) {
    throw new Error("Expected one document tab");
  }
  const tab = tabs[0].documentTab;
  if (Object.keys(tab.headers || {}).length || Object.keys(tab.footers || {}).length ||
      Object.keys(tab.footnotes || {}).length || Object.keys(tab.inlineObjects || {}).length ||
      Object.keys(tab.positionedObjects || {}).length) throw new Error("Unexpected visible document content");
  return tab.body!;
}

export function decodeSubject(value: string): string {
  return value.replace(/=\?UTF-8\?B\?([^?]+)\?=/gi, (_, s) => Buffer.from(s, "base64").toString("utf8"));
}

function plainBody(part?: gmail_v1.Schema$MessagePart): string {
  if (!part) return "";
  if (part.mimeType === "text/plain") return Buffer.from(part.body?.data || "", "base64url").toString("utf8");
  return (part.parts || []).map(plainBody).join("");
}

export function draftFields(draft: gmail_v1.Schema$Draft) {
  const headers = draft.message?.payload?.headers || [];
  const get = (name: string) => headers.filter(h => h.name?.toLowerCase() === name).map(h => h.value || "");
  return {
    found: true, draftId: draft.id, isDraft: draft.message?.labelIds?.includes("DRAFT") === true,
    to: get("to").join(","), cc: get("cc").join(","), bcc: get("bcc").join(","),
    subject: decodeSubject(get("subject").join("")), body: plainBody(draft.message?.payload),
  };
}

export function registerReviewLensTools(server: McpServer, auth: AuthManager) {
  const clients = async () => {
    const client = await auth.getAuthenticatedClient();
    return { drive: google.drive({ version: "v3", auth: client }),
      docs: google.docs({ version: "v1", auth: client }),
      gmail: google.gmail({ version: "v1", auth: client }) };
  };
  const register = (name: string, schema: Record<string, z.ZodTypeAny>,
    action: (args: any) => Promise<unknown>) => {
    server.tool(`reviewlens_${name}`, `ReviewLens ${name.replace(/_/g, " ")}. Does not send email.`, schema,
      async (args: any) => {
        try {
          const result = await action(args);
          return { content: [{ type: "text" as const, text: JSON.stringify({ success: true, ...result as object }) }] };
        } catch (error: any) {
          const status = Number(error?.response?.status || error?.status || error?.code);
          const category = status === 401 || status === 403 ? "ACCESS_DENIED" :
            status === 404 ? "NOT_FOUND" : error instanceof z.ZodError ? "INVALID_INPUT" : "REMOTE_STATE_UNCERTAIN";
          return { isError: true, content: [{ type: "text" as const,
            text: JSON.stringify({ success: false, error: category,
              message: category === "ACCESS_DENIED" ? "Check enabled APIs and authorize the added Google permissions with npm run auth." :
                "Operation did not complete with a verified result. Reconcile before retrying." }) }] };
        }
      });
  };

  register("authorization_status", {}, async () => {
    try {
      const envConfig = loadEnvOAuthConfig();
      if (envConfig) {
        const hasScopeList = Boolean(envConfig.tokens.scope);
        const granted = new Set((envConfig.tokens.scope || "").split(/\s+/).filter(Boolean));
        return {
          authFilesPresent: true,
          authMode: "env",
          needsAuthorization: !envConfig.tokens.refresh_token ||
            (hasScopeList && REQUIRED_SCOPES.some(scope => !granted.has(scope))),
          hasRefreshToken: Boolean(envConfig.tokens.refresh_token),
        };
      }

      const paths = getAuthPaths();
      await loadCredentialsJson(paths.credentialsPath);
      const tokens = await loadTokens(paths.tokenPath);
      const granted = new Set((tokens.scope || "").split(/\s+/));
      return { authFilesPresent: true,
        authMode: "file",
        needsAuthorization: !tokens.refresh_token || REQUIRED_SCOPES.some(scope => !granted.has(scope)),
        hasRefreshToken: Boolean(tokens.refresh_token) };
    } catch {
      return { authFilesPresent: false, needsAuthorization: true, hasRefreshToken: false };
    }
  });

  register("access_check", { folderId: id }, async ({ folderId }) => {
    const { drive, gmail } = await clients();
    const folder = (await drive.files.get({ fileId: folderId, supportsAllDrives: true,
      fields: "id,mimeType,trashed,capabilities(canAddChildren)" }, requestOptions)).data;
    const account = (await drive.about.get({ fields: "user(emailAddress)" }, requestOptions)).data;
    await gmail.users.drafts.list({ userId: "me", maxResults: 1 }, requestOptions);
    return { folderAccessible: folder.mimeType === "application/vnd.google-apps.folder" &&
      !folder.trashed && folder.capabilities?.canAddChildren === true,
      accountEmail: account.user?.emailAddress, draftAccess: true };
  });

  register("document_create", { folderId: id, title }, async ({ folderId, title }) => {
    const { drive } = await clients();
    const file = (await drive.files.create({ supportsAllDrives: true,
      requestBody: { name: title, mimeType: mime, parents: [folderId], appProperties: { reviewlens: "1" } },
      fields: "id" }, requestOptions)).data;
    return { documentId: file.id };
  });

  register("document_lookup", { folderId: id, title }, async ({ folderId, title }) => {
    const { drive } = await clients();
    const matches = [];
    let pageToken: string | undefined;
    do {
      const page = (await drive.files.list({
        q: `'${escapeQuery(folderId)}' in parents and name = '${escapeQuery(title)}' and mimeType = '${mime}' and trashed = false`,
        fields: "nextPageToken,incompleteSearch,files(id)", pageSize: 100, pageToken,
        supportsAllDrives: true, includeItemsFromAllDrives: true }, requestOptions)).data;
      if (page.incompleteSearch) throw new Error("Incomplete lookup");
      matches.push(...(page.files || []).map(f => ({ documentId: f.id })));
      pageToken = page.nextPageToken || undefined;
    } while (pageToken);
    return { matches };
  });

  const readDocument = async (documentId: string) => {
    const { drive, docs } = await clients();
    const file = (await drive.files.get({ fileId: documentId, supportsAllDrives: true,
      fields: "id,name,parents,trashed,appProperties" }, requestOptions)).data;
    if (file.trashed) return { found: false };
    const doc = (await docs.documents.get({ documentId, includeTabsContent: true }, requestOptions)).data;
    return { found: true, documentId, title: file.name, folderIds: file.parents || [],
      managed: file.appProperties?.reviewlens === "1", content: documentText(singleTabBody(doc).content),
      documentUrl: `https://docs.google.com/document/d/${documentId}/edit` };
  };
  register("document_read", { documentId: id }, async ({ documentId }) => {
    try { return await readDocument(documentId); }
    catch (error: any) { if (error?.response?.status === 404 || error?.code === 404) return { found: false }; throw error; }
  });

  register("document_update", { documentId: id, content }, async ({ documentId, content }) => {
    const { docs } = await clients();
    const doc = (await docs.documents.get({ documentId, includeTabsContent: true }, requestOptions)).data;
    const end = (singleTabBody(doc).content || []).at(-1)?.endIndex;
    if (!end || !doc.revisionId) throw new Error("Missing document revision");
    const requests: docs_v1.Schema$Request[] = [];
    if (end > 2) requests.push({ deleteContentRange: { range: { startIndex: 1, endIndex: end - 1 } } });
    requests.push({ insertText: { location: { index: 1 }, text: content.replace(/\n$/, "") } },
      { updateDocumentStyle: { documentStyle: {
        pageSize: { width: { magnitude: 595.3, unit: "PT" }, height: { magnitude: 841.9, unit: "PT" } },
        marginTop: { magnitude: 36, unit: "PT" }, marginBottom: { magnitude: 36, unit: "PT" },
        marginLeft: { magnitude: 36, unit: "PT" }, marginRight: { magnitude: 36, unit: "PT" },
      }, fields: "pageSize,marginTop,marginBottom,marginLeft,marginRight" } },
      { updateTextStyle: { range: { startIndex: 1, endIndex: content.replace(/\n$/, "").length + 1 },
        textStyle: { weightedFontFamily: { fontFamily: "Arial" }, fontSize: { magnitude: 11, unit: "PT" } },
        fields: "weightedFontFamily,fontSize" } },
      { updateParagraphStyle: { range: { startIndex: 1, endIndex: content.replace(/\n$/, "").length + 1 },
        paragraphStyle: { spaceAbove: { magnitude: 0, unit: "PT" }, spaceBelow: { magnitude: 3, unit: "PT" },
          lineSpacing: 100 }, fields: "spaceAbove,spaceBelow,lineSpacing" } });
    await docs.documents.batchUpdate({ documentId,
      requestBody: { writeControl: { requiredRevisionId: doc.revisionId }, requests } }, requestOptions);
    return await readDocument(documentId);
  });

  const readDraft = async (draftId: string) => {
    const { gmail } = await clients();
    return draftFields((await gmail.users.drafts.get({ userId: "me", id: draftId, format: "full" }, requestOptions)).data);
  };
  register("draft_read", { draftId: id }, async ({ draftId }) => {
    try { return await readDraft(draftId); }
    catch (error: any) { if (error?.response?.status === 404 || error?.code === 404) return { found: false }; throw error; }
  });
  register("draft_lookup", { subject: title }, async ({ subject }) => {
    const { gmail } = await clients();
    const matches = [];
    let pageToken: string | undefined;
    do {
      const page = (await gmail.users.drafts.list({ userId: "me", maxResults: 100, pageToken,
        q: `subject:"${subject.replace(/["\\]/g, " ")}"` }, requestOptions)).data;
      for (const item of page.drafts || []) {
        const draft = await readDraft(item.id!);
        if (draft.subject === subject) matches.push(draft);
      }
      pageToken = page.nextPageToken || undefined;
    } while (pageToken);
    return { matches };
  });
  const draftSchema = { to: sendEmailSchema.shape.to, subject: sendEmailSchema.shape.subject,
    body: sendEmailSchema.shape.body };
  register("draft_create", draftSchema, async (args) => {
    const input = sendEmailSchema.parse(args);
    const { gmail } = await clients();
    const draft = (await gmail.users.drafts.create({ userId: "me",
      requestBody: { message: { raw: buildMimeMessage(input) } } }, requestOptions)).data;
    return { draftId: draft.id };
  });
  register("draft_update", { draftId: id, ...draftSchema }, async (args) => {
    const input = sendEmailSchema.parse(args);
    const existing = await readDraft(args.draftId);
    if (!existing.isDraft) throw new Error("Draft has been sent or removed");
    const { gmail } = await clients();
    const draft = (await gmail.users.drafts.update({ userId: "me", id: args.draftId,
      requestBody: { message: { raw: buildMimeMessage(input) } } }, requestOptions)).data;
    return { draftId: draft.id };
  });
}
