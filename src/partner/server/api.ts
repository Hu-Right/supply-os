import { NextResponse } from "next/server";

export function apiError(status: number, code: string, message: string): NextResponse {
  return NextResponse.json({ error: { code, message } }, { status });
}

export const UNAUTHENTICATED = () => apiError(401, "UNAUTHENTICATED", "请先登录");
export const FORBIDDEN = (message = "没有权限访问该内容") => apiError(403, "FORBIDDEN", message);

export async function readJson(req: Request): Promise<Record<string, unknown> | null> {
  try {
    const body: unknown = await req.json();
    if (body && typeof body === "object" && !Array.isArray(body)) return body as Record<string, unknown>;
    return null;
  } catch {
    return null;
  }
}
