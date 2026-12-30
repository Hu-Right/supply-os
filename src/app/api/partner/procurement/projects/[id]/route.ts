import { NextRequest, NextResponse } from "next/server";
import {
  getWizardAccount,
  getWizardProjectDetail,
  patchWizardProject,
  WizardError,
} from "@/partner/server/procurement-wizard";
import {
  parseWizardId,
  unauthenticatedWizard,
  wizardErrorResponse,
} from "@/partner/server/wizard-http";

interface Ctx {
  params: Promise<{ id: string }>;
}

export async function GET(_req: NextRequest, { params }: Ctx) {
  const account = await getWizardAccount();
  if (!account) return unauthenticatedWizard();
  try {
    const id = parseWizardId((await params).id);
    const detail = await getWizardProjectDetail(account.id, id);
    if (!detail) throw new WizardError(404, "需求不存在");
    return NextResponse.json(detail);
  } catch (err) {
    return wizardErrorResponse(err);
  }
}

export async function PATCH(req: NextRequest, { params }: Ctx) {
  const account = await getWizardAccount();
  if (!account) return unauthenticatedWizard();
  try {
    const id = parseWizardId((await params).id);
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      throw new WizardError(400, "请求体不是合法 JSON");
    }
    const result = await patchWizardProject(account.id, id, body as Record<string, unknown>);
    return NextResponse.json(result);
  } catch (err) {
    return wizardErrorResponse(err);
  }
}
