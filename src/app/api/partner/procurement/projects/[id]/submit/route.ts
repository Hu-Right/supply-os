import { NextRequest, NextResponse } from "next/server";
import { getWizardAccount, submitWizardProject } from "@/partner/server/procurement-wizard";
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
    const result = await submitWizardProject(account.id, id, body.listConsistencyConfirmed === true);
    return NextResponse.json(result);
  } catch (err) {
    return wizardErrorResponse(err);
  }
}
