import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { registerReviewLensTools, draftFields } from "../src/reviewlens.js";

const api = vi.hoisted(() => ({
  files: { get: vi.fn(), create: vi.fn(), list: vi.fn() }, about: { get: vi.fn() },
  documents: { get: vi.fn(), batchUpdate: vi.fn() },
  drafts: { create: vi.fn(), update: vi.fn(), list: vi.fn(), get: vi.fn() }, send: vi.fn(),
}));
vi.mock("googleapis", () => ({ google: {
  drive: () => ({ files: api.files, about: api.about }), docs: () => ({ documents: api.documents }),
  gmail: () => ({ users: { drafts: api.drafts, messages: { send: api.send } } }),
} }));

describe("ReviewLens Workspace tools", () => {
  let handlers: Record<string, (args: any) => Promise<any>>;
  const call = async (name: string, args: any) => {
    const result = await handlers[`reviewlens_${name}`](args);
    return { error: !!result.isError, ...JSON.parse(result.content[0].text) };
  };
  const draft = (subject = "ReviewLens week", draftId = "draft1") => ({ id: draftId,
    message: { labelIds: ["DRAFT"], payload: { mimeType: "text/plain",
      headers: [{ name: "To", value: "operator@example.com" },
        { name: "Subject", value: `=?UTF-8?B?${Buffer.from(subject).toString("base64")}?=` }],
      body: { data: Buffer.from("Doc link\n").toString("base64url") } } } });

  beforeEach(() => {
    vi.resetAllMocks();
    handlers = {};
    const server = { tool: (name: string, _description: string, schema: any, handler: any) => {
      handlers[name] = (args) => handler(z.object(schema).parse(args));
    } };
    registerReviewLensTools(server as any, { getAuthenticatedClient: async () => ({}) } as any);
  });

  it("registers draft operations without a send operation", () => {
    expect(Object.keys(handlers)).toHaveLength(10);
    expect(handlers.reviewlens_send_email).toBeUndefined();
  });

  it("creates the document in the selected folder and disables retries", async () => {
    api.files.create.mockResolvedValue({ data: { id: "doc1" } });
    expect((await call("document_create", { folderId: "folder1", title: "ReviewLens week" })).documentId).toBe("doc1");
    expect(api.files.create).toHaveBeenCalledWith(expect.objectContaining({ requestBody: {
      name: "ReviewLens week", mimeType: "application/vnd.google-apps.document",
      parents: ["folder1"], appProperties: { reviewlens: "1" },
    } }), expect.objectContaining({ retry: false, timeout: 15000 }));
  });

  it("keeps both lookup pages and escapes Drive queries", async () => {
    api.files.list.mockResolvedValueOnce({ data: { files: [{ id: "doc1" }], nextPageToken: "page2" } })
      .mockResolvedValueOnce({ data: { files: [{ id: "doc2" }] } });
    const result = await call("document_lookup", { folderId: "folder1", title: "ReviewLens O'Reilly" });
    expect(result.matches).toHaveLength(2);
    expect(api.files.list.mock.calls[0][0].q).toContain("O\\'Reilly");
    expect(api.files.list.mock.calls[1][0].pageToken).toBe("page2");
  });

  it("holds incomplete lookup instead of claiming absence", async () => {
    api.files.list.mockResolvedValue({ data: { incompleteSearch: true, files: [] } });
    expect((await call("document_lookup", { folderId: "folder1", title: "week" })).success).toBe(false);
  });

  it("replaces content with a revision precondition and fixed layout, then reads back", async () => {
    api.documents.get.mockResolvedValueOnce({ data: { revisionId: "revision1", tabs: [{ documentTab: { body: { content: [{ endIndex: 6 }] } } }] } })
      .mockResolvedValueOnce({ data: { tabs: [{ documentTab: { body: { content: [{ paragraph: { elements: [{ textRun: { content: "New\n" } }] } }] } } }] } });
    api.documents.batchUpdate.mockResolvedValue({ data: {} });
    api.files.get.mockResolvedValue({ data: { name: "week", parents: ["folder1"], appProperties: { reviewlens: "1" } } });
    const result = await call("document_update", { documentId: "doc1", content: "New\n" });
    expect(result.content).toBe("New\n");
    expect(result.managed).toBe(true);
    const requests = api.documents.batchUpdate.mock.calls[0][0].requestBody;
    expect(requests.writeControl.requiredRevisionId).toBe("revision1");
    expect(requests.requests[0].deleteContentRange.range).toEqual({ startIndex: 1, endIndex: 5 });
    expect(requests.requests[1].insertText.text).toBe("New");
    expect(requests.requests[2].updateDocumentStyle.documentStyle.pageSize.height.unit).toBe("PT");
  });

  it("creates a draft with MIME and never sends mail", async () => {
    api.drafts.create.mockResolvedValue({ data: { id: "draft1" } });
    expect((await call("draft_create", { to: "operator@example.com", subject: "week", body: "Doc link\n" })).draftId).toBe("draft1");
    const raw = api.drafts.create.mock.calls[0][0].requestBody.message.raw;
    expect(Buffer.from(raw, "base64url").toString()).toContain("To: operator@example.com");
    expect(api.send).not.toHaveBeenCalled();
  });

  it("holds documents with multiple tabs instead of checking only the first", async () => {
    api.documents.get.mockResolvedValue({ data: { tabs: [
      { documentTab: { body: { content: [] } } }, { documentTab: { body: { content: [] } } },
    ] } });
    api.files.get.mockResolvedValue({ data: { name: "week", parents: ["folder1"], appProperties: { reviewlens: "1" } } });
    expect((await call("document_read", { documentId: "doc1" })).success).toBe(false);
    expect(api.documents.batchUpdate).not.toHaveBeenCalled();
  });

  it("reads draft subject, labels, recipients and UTF-8 body", () => {
    const result = draftFields(draft("ReviewLens café"));
    expect(result.subject).toBe("ReviewLens café");
    expect(result.body).toBe("Doc link\n");
    expect(result.isDraft).toBe(true);
  });

  it("returns removed drafts as absent and never recreates them", async () => {
    api.drafts.get.mockRejectedValue({ code: 404 });
    expect((await call("draft_read", { draftId: "gone" })).found).toBe(false);
    expect((await call("draft_update", { draftId: "gone", to: "operator@example.com", subject: "week", body: "link" })).success).toBe(false);
    expect(api.drafts.create).not.toHaveBeenCalled();
    expect(api.drafts.update).not.toHaveBeenCalled();
  });

  it("finds exact draft subjects across pages", async () => {
    api.drafts.list.mockResolvedValueOnce({ data: { drafts: [{ id: "draft1" }], nextPageToken: "page2" } })
      .mockResolvedValueOnce({ data: { drafts: [{ id: "draft2" }] } });
    api.drafts.get.mockResolvedValueOnce({ data: draft("ReviewLens week") })
      .mockResolvedValueOnce({ data: draft("ReviewLens week extra", "draft2") });
    expect((await call("draft_lookup", { subject: "ReviewLens week" })).matches).toHaveLength(1);
  });

  it("does not leak upstream errors or credentials", async () => {
    api.files.create.mockRejectedValue(new Error("PRIVATE_TEST_VALUE"));
    const result = await call("document_create", { folderId: "folder1", title: "week" });
    expect(JSON.stringify(result)).not.toContain("PRIVATE_TEST_VALUE");
    expect(result.success).toBe(false);
  });

  it("checks folder edit capability and draft access", async () => {
    api.files.get.mockResolvedValue({ data: { mimeType: "application/vnd.google-apps.folder", capabilities: { canAddChildren: true } } });
    api.about.get.mockResolvedValue({ data: { user: { emailAddress: "operator@example.com" } } });
    api.drafts.list.mockResolvedValue({ data: {} });
    const result = await call("access_check", { folderId: "folder1" });
    expect(result.folderAccessible).toBe(true);
    expect(result.draftAccess).toBe(true);
  });
});
