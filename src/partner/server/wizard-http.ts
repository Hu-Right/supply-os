import "server-only";
import { NextResponse } from "next/server";
import { WizardError } from "./procurement-wizard";

export function unauthenticatedWizard(): NextResponse {
  return NextResponse.json(
    { error: { code: "UNAUTHENTICATED", message: "请先登录" } },
    { status: 401 },
  );
}

export function wizardErrorResponse(err: unknown): NextResponse {
  if (err instanceof WizardError) {
    return NextResponse.json(
      { error: { code: err.code, message: err.message } },
      { status: err.status },
    );
  }
  console.error("[api/procurement] wizard failed:", err);
  return NextResponse.json(
    { error: { code: "INTERNAL_ERROR", message: "服务暂时不可用，请稍后重试" } },
    { status: 500 },
  );
}

export function parseWizardId(raw: string): number {
  const id = Number(raw);
  if (!Number.isFinite(id) || id <= 0) throw new WizardError(400, "无效的需求编号");
  return id;
}
