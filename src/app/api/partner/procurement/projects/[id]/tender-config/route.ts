import { NextRequest, NextResponse } from "next/server";
import {
  getWizardAccount,
  saveWizardTenderConfig,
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

export async function PUT(req: NextRequest, { params }: Ctx) {
  const account = await getWizardAccount();
  if (!account) return unauthenticatedWizard();
  try {
    const id = parseWizardId((await params).id);
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || Array.isArray(body)) throw new WizardError(400, "请求数据格式错误");
    await saveWizardTenderConfig(account.id, id, body);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return wizardErrorResponse(err);
  }
}
