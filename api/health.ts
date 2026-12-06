export async function GET(): Promise<Response> {
  return Response.json(
    {
      status: "ok",
      service: "google-workspace-mcp",
    },
    { status: 200 }
  );
}
