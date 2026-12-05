import { handleAgentSharePublicRequest } from "@repo/api/harness";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ token: string }> },
): Promise<Response> {
  const { token } = await params;
  return await handleAgentSharePublicRequest(request, token);
}
