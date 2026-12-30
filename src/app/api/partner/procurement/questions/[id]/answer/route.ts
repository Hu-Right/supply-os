import { NextRequest, NextResponse } from "next/server";
import { answerWizardQuestion, getWizardAccount, WizardError } from "@/partner/server/procurement-wizard";
import {
  parseWizardId,
  unauthenticatedWizard,
  wizardErrorResponse,
} from "@/partner/server/wizard-http";

interface Ctx {
  params: Promise<{ id: string }>;
}

export async function POST(req: NextRequest, { params }: Ctx) {
  const account = await getWizardAccount();
  if (!account) return unauthenticatedWizard();
  try {
    const questionId = parseWizardId((await params).id);
    let body: Record<string, unknown> = {};
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      body = {};
    }
    if (body.nonSubstantiveAttestation !== true) {
      throw new WizardError(400, "答复前必须确认不改变采购范围、供应商资格和评标办法");
    }
    const result = await answerWizardQuestion(
      account.id,
      questionId,
      body.answer == null ? "" : String(body.answer),
      true,
    );
    return NextResponse.json(result);
  } catch (err) {
    return wizardErrorResponse(err);
  }
}
