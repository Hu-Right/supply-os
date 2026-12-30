import { NextRequest, NextResponse } from "next/server";
import {
  getWizardAccount,
  replaceWizardItems,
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
    const body = (await req.json().catch(() => null)) as {
      lots?: unknown;
      items?: unknown;
    } | null;
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      throw new WizardError(400, "请求体不是合法 JSON");
    }
    const lots = Array.isArray(body.lots) ? body.lots : [];
    const items = Array.isArray(body.items) ? body.items : [];
    const result = await replaceWizardItems(account.id, id, lots as never[], items as never[]);
    return NextResponse.json(result);
  } catch (err) {
    return wizardErrorResponse(err);
  }
}
