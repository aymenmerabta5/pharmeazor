import { handleAgentSharesRequest } from "@repo/api/harness";

export async function GET(request: Request): Promise<Response> {
  return await handleAgentSharesRequest(request);
}

export async function POST(request: Request): Promise<Response> {
  return await handleAgentSharesRequest(request);
}

export async function DELETE(request: Request): Promise<Response> {
  return await handleAgentSharesRequest(request);
}
