import { NextRequest } from "next/server";
import { analyticsProxyOptionsResponse, proxyAnalyticsRequest } from "@/server/analytics-proxy";

interface RouteParams {
  params: Promise<{ path?: string[] }>;
}

async function proxyCatchAll(request: NextRequest, ctx: RouteParams): Promise<Response> {
  const resolved = await ctx.params;
  return proxyAnalyticsRequest(request, resolved.path?.join("/") ?? "");
}

export async function POST(request: NextRequest, ctx: RouteParams): Promise<Response> {
  return proxyCatchAll(request, ctx);
}

export async function GET(request: NextRequest, ctx: RouteParams): Promise<Response> {
  return proxyCatchAll(request, ctx);
}

export async function OPTIONS(): Promise<Response> {
  return analyticsProxyOptionsResponse();
}
