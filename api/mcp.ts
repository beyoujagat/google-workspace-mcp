import { handleMcpHttpRequest } from "../src/http.js";

export async function POST(request: Request): Promise<Response> {
  return handleMcpHttpRequest(request);
}

export async function GET(request: Request): Promise<Response> {
  return handleMcpHttpRequest(request);
}

export async function DELETE(request: Request): Promise<Response> {
  return handleMcpHttpRequest(request);
}
