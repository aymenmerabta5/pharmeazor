import { handleAgentAnnotationsRequest } from "@repo/api/harness";

export async function GET(request: Request): Promise<Response> {
  return await handleAgentAnnotationsRequest(request);
}

export async function POST(request: Request): Promise<Response> {
  return await handleAgentAnnotationsRequest(request);
}
