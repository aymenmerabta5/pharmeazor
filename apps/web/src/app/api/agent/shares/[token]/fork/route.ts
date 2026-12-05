import { handleAgentShareForkRequest } from "@repo/api/harness";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ token: string }> },
): Promise<Response> {
  const { token } = await params;
  return await handleAgentShareForkRequest(request, token);
}
