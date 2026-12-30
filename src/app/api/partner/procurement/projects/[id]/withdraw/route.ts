import { NextRequest, NextResponse } from "next/server";
import { getWizardAccount, withdrawWizardProject } from "@/partner/server/procurement-wizard";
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
    let body: Record<string, unknown> = {};
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      body = {};
    }
    const result = await withdrawWizardProject(
      account.id,
      id,
      body.reason == null ? "" : String(body.reason),
    );
    return NextResponse.json(result);
  } catch (err) {
    return wizardErrorResponse(err);
  }
}
