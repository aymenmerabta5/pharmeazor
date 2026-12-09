import { NextRequest } from "next/server";
import { analyticsProxyOptionsResponse, proxyAnalyticsRequest } from "@/server/analytics-proxy";

export async function POST(request: NextRequest): Promise<Response> {
  return proxyAnalyticsRequest(request);
}

export async function GET(request: NextRequest): Promise<Response> {
  return proxyAnalyticsRequest(request);
}

export async function OPTIONS(): Promise<Response> {
  return analyticsProxyOptionsResponse();
}
