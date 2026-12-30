import { NextRequest, NextResponse } from "next/server";
import {
  addWizardAddendum,
  getWizardAccount,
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

export async function POST(req: NextRequest, { params }: Ctx) {
  const account = await getWizardAccount();
  if (!account) return unauthenticatedWizard();
  try {
    const id = parseWizardId((await params).id);
    let body: Record<string, unknown>;
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      body = {};
    }
    const changeType = String(body.changeType ?? "");
    if (changeType !== "clarification" && changeType !== "correction" && changeType !== "major") {
      throw new WizardError(400, "changeType 必须是 clarification、correction 或 major");
    }
    const result = await addWizardAddendum(account.id, id, {
      title: String(body.title ?? ""),
      body: String(body.body ?? ""),
      changeType,
      nonSubstantiveAttestation: body.nonSubstantiveAttestation === true,
    });
    return NextResponse.json(result);
  } catch (err) {
    return wizardErrorResponse(err);
  }
}
