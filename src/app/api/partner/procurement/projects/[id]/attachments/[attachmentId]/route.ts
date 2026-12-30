import { NextRequest, NextResponse } from "next/server";
import {
  deleteWizardAttachment,
  getWizardAccount,
} from "@/partner/server/procurement-wizard";
import {
  parseWizardId,
  unauthenticatedWizard,
  wizardErrorResponse,
} from "@/partner/server/wizard-http";

interface Ctx {
  params: Promise<{ id: string; attachmentId: string }>;
}

export async function DELETE(_req: NextRequest, { params }: Ctx) {
  const account = await getWizardAccount();
  if (!account) return unauthenticatedWizard();
  try {
    const raw = await params;
    const projectId = parseWizardId(raw.id);
    const attachmentId = Number(raw.attachmentId);
    if (!Number.isInteger(attachmentId) || attachmentId <= 0) {
      return NextResponse.json({ error: { code: "INVALID_PARAMS", message: "无效的附件 ID" } }, { status: 400 });
    }
    const removed = await deleteWizardAttachment(account.id, projectId, attachmentId);
    if (!removed) {
      return NextResponse.json({ error: { code: "NOT_FOUND", message: "附件不存在或已随版本冻结" } }, { status: 404 });
    }
    return NextResponse.json(removed);
  } catch (err) {
    return wizardErrorResponse(err);
  }
}
