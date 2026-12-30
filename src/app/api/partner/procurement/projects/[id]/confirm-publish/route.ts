import { NextRequest, NextResponse } from "next/server";
import { confirmWizardPublish, getWizardAccount } from "@/partner/server/procurement-wizard";
import {
  parseWizardId,
  unauthenticatedWizard,
  wizardErrorResponse,
} from "@/partner/server/wizard-http";

interface Ctx {
  params: Promise<{ id: string }>;
}

export async function POST(_req: NextRequest, { params }: Ctx) {
  const account = await getWizardAccount();
  if (!account) return unauthenticatedWizard();
  try {
    const id = parseWizardId((await params).id);
    const result = await confirmWizardPublish(account.id, id);
    return NextResponse.json(result);
  } catch (err) {
    return wizardErrorResponse(err);
  }
}
